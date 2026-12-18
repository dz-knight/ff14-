using Lumina;
using Lumina.Data;
using Lumina.Excel;
using System.Text.Json;

internal static class LocalEncyclopedia
{
    public static void Export(GameData game, ExcelSheet<RawRow> items, string folder)
    {
        ExcelSheet<RawRow> Sheet(string name) => game.Excel.GetSheet<RawRow>(Language.ChineseSimplified, name);
        static int Num(RawRow r, int i) => Convert.ToInt32(r.ReadColumn(i));
        static string Text(ExcelSheet<RawRow> sheet, int id, int column = 0) =>
            id > 0 && sheet.HasRow((uint)id) ? sheet.GetRow((uint)id).ReadStringColumn(column).ToString().Trim() : "";
        var quests = Sheet("Quest");
        var levels = Sheet("Level");
        var maps = Sheet("Map");
        var places = Sheet("PlaceName");
        var npcs = Sheet("ENpcResident");
        var genres = Sheet("JournalGenre");
        var categories = Sheet("ItemUICategory");
        var gathering = Sheet("GatheringItem");
        var nodes = Sheet("GatheringPointBase");
        var points = Sheet("GatheringPoint");
        var areas = Sheet("TerritoryType");
        var types = Sheet("GatheringType");
        var ranks = Sheet("GatheringItemLevelConvertTable");

        // CN 2026.10 raw sheet layout. Fail before writing if these joins moved.
        if (Num(quests.GetRow(66358), 39) != 1004917 || Num(quests.GetRow(66358), 1608) != 3599 ||
            Num(gathering.GetRow(77), 0) != 5114 || Num(points.GetRow(30491), 3) != 177 ||
            Text(categories, Num(items.GetRow(36060), 15)) != "食品")
            throw new InvalidDataException("Check CN quest, item and gathering columns.");

        object? Location(int id)
        {
            if (id <= 0 || !levels.HasRow((uint)id)) return null;
            var p = levels.GetRow((uint)id);
            var mapId = (uint)Num(p, 7);
            if (mapId == 0 || !maps.HasRow(mapId)) return null;
            var map = maps.GetRow(mapId);
            return new {
                X = p.ReadColumn(0), Y = p.ReadColumn(2),
                Map = new {
                    SizeFactor = Num(map, 7), OffsetX = Num(map, 8), OffsetY = Num(map, 9),
                    PlaceNameRegion = new { Name = Text(places, Num(map, 10)) },
                    PlaceName = new { Name = Text(places, Num(map, 11)) }
                }
            };
        }

        var records = new List<object>();
        foreach (var q in quests)
        {
            var name = Text(quests, (int)q.RowId).TrimStart('\uE0BE', ' ');
            if (name.Length == 0) continue;
            var rewards = new List<object>();
            foreach (var (start, count, slots, optional) in new[] { (1580,1587,7,false), (1608,1613,5,true) })
            for (var i = 0; i < slots; i++)
            {
                var item = Num(q, start + i);
                if (item <= 0) continue;
                var label = Text(items, item);
                rewards.Add(new { optional, item, name = label.Length > 0 ? label : $"物品 #{item}", count = Num(q, count + i) });
            }
            records.Add(new {
                ID = q.RowId, Name = name, ClassJobLevel0 = Num(q, 4),
                Previous = new[] { 9, 11, 12 }.Select(c => Num(q,c)).Where(i => i > 0).ToArray(),
                IssuerStart = new { Name = Text(npcs, Num(q, 39)) },
                IssuerLocation = Location(Num(q, 40)),
                JournalGenre = new { Name = Text(genres, Num(q, 1642), 3) },
                ExpFactor = Num(q, 1569), GilReward = Num(q, 1570), rewards
            });
        }

        var byItem = new Dictionary<int, HashSet<object>>();
        void AddPoint(int gatheringId, RawRow point)
        {
            if (gatheringId <= 0 || !gathering.HasRow((uint)gatheringId)) return;
            var entry = gathering.GetRow((uint)gatheringId);
            var id = Num(entry, 0);
            var nodeId = (uint)Num(point, 3);
            var territory = (uint)Num(point, 7);
            if (id <= 0 || !nodes.HasRow(nodeId) || territory <= 1 || !areas.HasRow(territory)) return;
            var node = nodes.GetRow(nodeId);
            var type = (uint)Num(node, 0);
            if (type > 3) return;
            var zone = Text(places, Num(areas.GetRow(territory), 5));
            if (zone.Length == 0) return;
            var rank = (uint)Num(entry, 1);
            if (!byItem.TryGetValue(id, out var list)) byItem[id] = list = [];
            list.Add(new {
                type = types.GetRow(type).ReadStringColumn(0).ToString(),
                level = Num(node, 1), rank = ranks.HasRow(rank) ? Num(ranks.GetRow(rank), 0) : 0,
                zone, place = Text(places, Num(point, 8))
            });
        }
        foreach (var group in game.Excel.GetSubrowSheet<RawSubrow>(Language.ChineseSimplified,"GatheringItemPoint"))
        foreach (var link in group)
        {
            var point = Convert.ToUInt32(link.ReadColumn(0));
            if (points.HasRow(point)) AddPoint((int)link.RowId, points.GetRow(point));
        }
        foreach (var point in points)
        {
            var id = (uint)Num(point, 3);
            if (!nodes.HasRow(id)) continue;
            var node = nodes.GetRow(id);
            for (int i = 2; i <= 9; i++) AddPoint(Num(node, i), point);
        }

        var metadata = items.Where(i => i.RowId > 0 && Num(i, 16) > 0)
            .ToDictionary(i => i.RowId, i => new object[] { Num(i, 11), Text(categories, Num(i, 15)), i.ReadColumn(27) });
        Directory.CreateDirectory(folder);
        var options = new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
        File.WriteAllText(Path.Combine(folder,"quests.min.json"), JsonSerializer.Serialize(records, options));
        File.WriteAllText(Path.Combine(folder,"gather.min.json"), JsonSerializer.Serialize(new { byItem, metadata }, options));
        Console.WriteLine($"Exported {records.Count} named quests, {byItem.Count} gathered items and {metadata.Count} item records.");
    }
}
