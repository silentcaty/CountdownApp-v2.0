# Run from the repository root, after the shared web build.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path .).Path
if (!(Test-Path -LiteralPath 'build/web/app.js')) { throw 'Run npm run build first.' }
$env:CGO_ENABLED = '0'
go -C lan build -trimpath -buildvcs=false -ldflags '-s -w' -o ..\build\CountdownLocal.exe .
if ($LASTEXITCODE) { throw 'Local service build failed. Install Go 1.24 or later.' }
$version = '1.0.4402.50'
$sdk = $env:COUNTDOWN_WEBVIEW2
if (!$sdk) {
    $sdk = Join-Path $root "build/wv-$version"
    if (!(Test-Path "$sdk/lib/net462/Microsoft.Web.WebView2.Core.dll")) {
        $package = 'build/WebView2.zip'
        Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $package
        if ((Get-FileHash $package).Hash -ne 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B') {
            throw 'Unexpected WebView2 archive'
        }
        Expand-Archive -LiteralPath $package -DestinationPath $sdk
    }
}
$lib = "$sdk/lib/net462"
$wv = 'Microsoft.Web.WebView2'
New-Item -ItemType Directory -Force 'dist' | Out-Null
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = Join-Path $root 'build/windows.zip'
$stream = [System.IO.File]::Open($archive, [System.IO.FileMode]::Create)
$zip = [System.IO.Compression.ZipArchive]::new($stream, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in (Get-ChildItem -LiteralPath build/web -Recurse -File)) {
        $name = $file.FullName.Substring((Join-Path $root 'build').Length + 1).Replace('\','/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $name) | Out-Null
    }
    foreach ($file in @("$root/build/CountdownLocal.exe","$lib/$wv.Core.dll","$lib/$wv.WinForms.dll","$sdk/runtimes/win-x64/native/WebView2Loader.dll")) {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file, [IO.Path]::GetFileName($file)) | Out-Null
    }
} finally { $zip.Dispose(); $stream.Dispose() }

$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /out:dist/countdown_app.exe `
    /win32icon:build/clock.ico /win32manifest:windows/app.manifest /resource:build/windows.zip,payload `
    /reference:System.Windows.Forms.dll /reference:System.Web.Extensions.dll /reference:System.IO.Compression.dll `
    /reference:System.Drawing.dll /reference:System.Security.dll /reference:System.Net.Http.dll `
    "/reference:$lib/$wv.Core.dll" "/reference:$lib/$wv.WinForms.dll" /utf8output windows\Program.cs windows\MainWindow.cs windows\Storage.cs windows\LocalService.cs
if ($LASTEXITCODE) { throw 'C# compilation failed.' }
Get-Item dist/countdown_app.exe | Select-Object Name,Length
