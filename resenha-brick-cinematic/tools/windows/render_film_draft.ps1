param([string]$Blender = "", [switch]$ValidateOnly)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $Root
if (-not $ValidateOnly -and $Root.Length -gt 100) { throw "Caminho muito longo. Extraia resenha-brick-cinematic em C:\Resenha antes de continuar." }
$Mode = if ($ValidateOnly) { "p05_validation_v3" } else { "p05draft_v3" }
$Out = Join-Path $Root "renders\$Mode"
New-Item -ItemType Directory -Force -Path $Out | Out-Null
Start-Transcript -Path (Join-Path $Out "PREVIA_LOG.txt") -Append | Out-Null
try {
    if (-not $Blender) {
        $cands = @()
        foreach ($base in @("$env:ProgramFiles\Blender Foundation", "$env:LOCALAPPDATA\Programs\Blender Foundation")) {
            if (Test-Path $base) { $cands += Get-ChildItem -Path $base -Recurse -Filter blender.exe -Depth 3 -ErrorAction SilentlyContinue }
        }
        $Blender = ($cands | Sort-Object { $_.VersionInfo.FileVersion } -Descending | Select-Object -First 1).FullName
    }
    if (-not $Blender -or -not (Test-Path $Blender)) { throw "Blender nao encontrado. Use -Blender com o caminho do executavel." }
    $VerDir = Get-ChildItem (Split-Path $Blender) -Directory | Where-Object { $_.Name -match '^\d+\.\d+$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
    if (-not $VerDir -or [version]$VerDir.Name -lt [version]"5.0") { throw "Blender 5.x necessario." }
    $Py = Join-Path $VerDir.FullName "python\bin\python.exe"
    $Deps = Join-Path $Root "tools\windows\pydeps"
    if (-not (Test-Path (Join-Path $Deps "PIL"))) {
        & $Py -m ensurepip --upgrade
        if ($LASTEXITCODE -ne 0) { throw "ensurepip falhou." }
        & $Py -m pip install --target $Deps pillow
        if ($LASTEXITCODE -ne 0) { throw "Pillow falhou." }
    }
    $env:PYTHONPATH = $Deps
    if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { throw "FFmpeg nao encontrado no PATH." }
    if (-not (Test-Path "assets\audio\narration_original.mp3")) { throw "Narração original ausente em assets\audio\narration_original.mp3." }
    & $Py -c "import numpy, PIL"
    if ($LASTEXITCODE -ne 0) { throw "Python precisa de NumPy e Pillow." }
    $Probe = Join-Path $Out "gpu_probe.json"
    & $Blender -b --python-exit-code 1 --python tools\windows\probe_gpu.py -- $Probe
    if ($LASTEXITCODE -ne 0) { throw "GPU probe falhou." }
    $gpu = Get-Content $Probe -Raw | ConvertFrom-Json
    if (-not $gpu.hip_ok) { throw "HIP indisponivel. Cancelado." }
    $env:RBC_DEVICE = "HIP"
    $env:RBC_REQUIRE_GPU = "1"
    $shots = @(
        @{ id="S01"; module="s01_opening"; frames="1-180" },
        @{ id="S02"; module="s_phase05"; frames="181-459" },
        @{ id="S03"; module="s_phase05"; frames="460-783" },
        @{ id="S04"; module="s_phase05"; frames="784-969" },
        @{ id="S05"; module="s_phase05"; frames="970-1098" },
        @{ id="S06"; module="s_phase05"; frames="1099-1191" }
    )
    if ($ValidateOnly) {
        $samples = @{
            S01=@(164); S02=@(187,258); S03=@(554,592,676,715)
            S04=@(887,903,929); S05=@(971,1022,1092); S06=@(1150)
        }
        foreach ($shot in $shots) {
            $env:RBC_SHOT = $shot.id
            $dest = Join-Path $Out $shot.id
            $frames = $samples[$shot.id] -join ","
            & $Blender -b --python-exit-code 1 --python blender\render_shot.py -- $shot.module --profile film_draft --frames $frames --out $dest
            if ($LASTEXITCODE -ne 0) { throw ("Falha na validacao de " + $shot.id) }
        }
        & $Py src\utils\assemble_film_draft.py $Out --validate-only
        if ($LASTEXITCODE -ne 0) { throw "Falha na composicao da validacao." }
        Write-Host "VALIDACAO HIP: $Out"
        return
    }
    foreach ($shot in $shots) {
        $env:RBC_SHOT = $shot.id
        Write-Host ("=== " + $shot.id + " " + $shot.frames + " ===") -ForegroundColor Green
        $dest = Join-Path $Out $shot.id
        & $Blender -b --python-exit-code 1 --python blender\render_shot.py -- $shot.module --profile film_draft --frames $shot.frames --out $dest
        if ($LASTEXITCODE -ne 0) { throw ("Falha em " + $shot.id + ". Execute novamente para retomar.") }
    }
    & $Py src\utils\assemble_film_draft.py $Out
    if ($LASTEXITCODE -ne 0) { throw "Montagem falhou. Quadros preservados." }
    Write-Host "PREVIA: $Out\PREVIA_COMPLETA.mp4" -ForegroundColor Green
} finally {
    Stop-Transcript | Out-Null
    Remove-Item Env:RBC_SHOT -ErrorAction SilentlyContinue
    Remove-Item Env:RBC_REQUIRE_GPU -ErrorAction SilentlyContinue
}
