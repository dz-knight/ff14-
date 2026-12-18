@echo off
setlocal
rem Regenerate the bilingual item mapping (data/item_mapping.min.json) in one
rem step. Run this after each CN game version bump instead of hand-editing data.
rem
rem   update_mapping.bat [sqpack_path]
rem
rem   sqpack_path  optional - path to the CN client's sqpack folder.
rem                default: E:\ff14\最终幻想XIV\game\sqpack  (edit below if yours differs)
rem
rem The tool reads the Chinese client sheets + XIVAPI EN names, then writes the
rem merged tradable-item mapping straight into this repo's data/ folder (the
rem output path auto-resolves to the repo that contains this script).

set "ROOT=%~dp0"
cd /d "%ROOT%"

set "SQPACK=%~1"
if "%SQPACK%"=="" set "SQPACK=E:\ff14\最终幻想XIV\game\sqpack"

echo Using sqpack: %SQPACK%
echo Output will auto-resolve to this repo's data\ folder.
echo.

dotnet run --project tools\ItemMappingBuilder\ItemMappingBuilder.csproj -c Release -- "%SQPACK%"
if errorlevel 1 (
  echo.
  echo Mapping build failed. Check that the sqpack path exists and XIVAPI is reachable.
  exit /b 1
)

echo.
node tools\build-web-data.js
if errorlevel 1 exit /b 1
echo Done. Mapping and web indexes regenerated.
endlocal
