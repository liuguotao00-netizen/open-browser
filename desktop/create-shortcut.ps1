$ErrorActionPreference = 'Stop'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'open-browser.lnk'))
$link.TargetPath = Join-Path $PSScriptRoot 'node\node.exe'
$link.Arguments = '"' + (Join-Path $PSScriptRoot 'app\service.mjs') + '" --chromium'
$link.WorkingDirectory = $PSScriptRoot
$link.IconLocation = (Join-Path $PSScriptRoot 'open-browser.ico') + ',0'
$link.WindowStyle = 7
$language = if ($env:OPEN_BROWSER_LOCALE) { $env:OPEN_BROWSER_LOCALE } else { (Get-UICulture).Name }
$link.Description = if ($language -match '^zh($|[-_.@])') {
    '与 Agent 一起浏览网页，随时在标签页接管任务'
} else {
    'Browse with agents and take over a task in its tab'
}
$link.Save()
