using Lumina;
using Lumina.Data;
using Lumina.Excel;
using System.Text.Json;

internal static class LocalCatalog
{
    // CN 2026.10 layout. Check a known recipe before using raw column offsets.
    public static string Build(GameData data, ExcelSheet<RawRow> items)
    {
        ExcelSheet<RawRow> Sheet(string name) => data.Excel.GetSheet<RawRow>(Language.ChineseSimplified, name);
        static int Read(RawRow r, int column) => Convert.ToInt32(r.ReadColumn(column));
        static string Name(RawRow row) => row.ReadStringColumn(0).ToString().Trim();
        var recipes = Sheet("Recipe");
        var levels = Sheet("RecipeLevelTable");
        var crafts = Sheet("CraftType");
        if (Read(recipes.GetRow(931), 4) != 4682 || Read(items.GetRow(5056), 25) != 9)
            throw new InvalidDataException("Check CN catalog columns after game update.");

        var names = new Dictionary<int, string>();
        var rows = new List<object[]>();
        foreach (var r in recipes)
        {
            int result = Read(r, 4);
            if (result <= 0 || !items.HasRow((uint)result)) continue;
            var materials = new List<int>();
            for (int column = 6; column < 22; column += 2)
            {
                int id = Read(r, column), count = Read(r, column + 1);
                if (id <= 0 || count <= 0) continue;
                materials.Add(id);
                materials.Add(count);
                names.TryAdd(id, Name(items.GetRow((uint)id)));
            }
            if (materials.Count == 0) continue;
            names.TryAdd(result, Name(items.GetRow((uint)result)));
            rows.Add([r.RowId, result, Read(r, 5), crafts.GetRow((uint)Read(r, 1)).ReadStringColumn(2).ToString(),
                Read(levels.GetRow((uint)Read(r, 2)), 0), materials]);
        }

        var shops = new Dictionary<int, List<uint>>();
        var prices = new Dictionary<int, int>();
        foreach (var group in data.Excel.GetSubrowSheet<RawSubrow>(Language.ChineseSimplified, "GilShopItem"))
        foreach (var shop in group)
        {
            int id = Convert.ToInt32(shop.ReadColumn(0));
            if (id <= 0 || !items.HasRow((uint)id)) continue;
            if (!shops.TryGetValue(id, out var ids)) shops[id] = ids = [];
            if (!ids.Contains(shop.RowId)) ids.Add(shop.RowId);
            prices[id] = Read(items.GetRow((uint)id), 25);
        }

        var shopIds = shops.Values.SelectMany(ids => ids).ToHashSet();
        var residents = Sheet("ENpcResident");
        var maps = Sheet("Map");
        var places = Sheet("PlaceName");
        var vendors = new Dictionary<uint, List<object>>();
        var locations = Sheet("Level").Where(l => Read(l, 5) == 8 && Read(l, 7) > 0)
            .ToLookup(l => (uint)Read(l, 6));
        foreach (var npc in Sheet("ENpcBase"))
        {
            if (!residents.HasRow(npc.RowId)) continue;
            var refs = Enumerable.Range(2, 32).Select(i => Convert.ToUInt32(npc.ReadColumn(i)))
                .Where(shopIds.Contains).Distinct().ToArray();
            if (refs.Length == 0) continue;
            var name = Name(residents.GetRow(npc.RowId));
            if (name.Length == 0) continue;
            foreach (var l in locations[npc.RowId])
            {
                var map = maps.GetRow((uint)Read(l, 7));
                var place = Name(places.GetRow((uint)Read(map, 11)));
                var scale = Read(map, 7) / 100.0;
                if (place.Length == 0 || scale <= 0) continue;
                double Axis(int col, int offset) => Math.Round(1 + 41 / scale *
                    (((Convert.ToDouble(l.ReadColumn(col)) + Read(map, offset)) * scale + 1024) / 2048), 1);
                foreach (var shop in refs)
                {
                    if (!vendors.TryGetValue(shop, out var list)) vendors[shop] = list = [];
                    list.Add(new { npcName = name, mapName = place, x = Axis(0, 8), y = Axis(2, 9) });
                }
            }
        }
        Console.WriteLine($"Recipes {rows.Count}, shop items {shops.Count}, located shops {vendors.Count}");
        return JsonSerializer.Serialize(new { version = 1, recipes = rows, names, shops, prices, vendors },
            new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
    }
}
