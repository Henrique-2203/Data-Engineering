param([string]$Blender = "")
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $Root
$Out = Join-Path $Root ("renders\phase05_validation\" + (Get-Date -Format "yyyyMMdd_HHmmss"))
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$failed = @()
Start-Transcript -Path (Join-Path $Out "VALIDACAO.txt") | Out-Null
try {
    if (-not $Blender) {
        $cands = @()
        foreach ($base in @("$env:ProgramFiles\Blender Foundation", "$env:LOCALAPPDATA\Programs\Blender Foundation", "$env:ProgramFiles\Steam\steamapps\common\Blender", "${env:ProgramFiles(x86)}\Steam\steamapps\common\Blender")) {
            if (Test-Path $base) { $cands += Get-ChildItem -Path $base -Recurse -Filter blender.exe -Depth 3 -ErrorAction SilentlyContinue }
        }
        $Blender = ($cands | Sort-Object { $_.VersionInfo.FileVersion } -Descending | Select-Object -First 1).FullName
    }
    if (-not $Blender -or -not (Test-Path $Blender)) { throw "Blender nao encontrado. Use -Blender com o caminho do executavel." }
    $Blender = (Resolve-Path $Blender).Path
    $VerDir = Get-ChildItem (Split-Path $Blender) -Directory | Where-Object { $_.Name -match '^\d+\.\d+$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
    if (-not $VerDir -or [version]$VerDir.Name -lt [version]"5.0") { throw "Blender 5.x necessario." }
    $Py = Join-Path $VerDir.FullName "python\bin\python.exe"
    $Deps = Join-Path $Root "tools\windows\pydeps"
    if (-not (Test-Path (Join-Path $Deps "PIL"))) {
        & $Py -m ensurepip --upgrade
        if ($LASTEXITCODE -ne 0) { throw "Falha no ensurepip." }
        & $Py -m pip install --target $Deps pillow
        if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar Pillow." }
    }
    $env:PYTHONPATH = $Deps
    $Probe = Join-Path $Out "gpu_probe.json"
    & $Blender -b --python-exit-code 1 --python tools\windows\probe_gpu.py -- $Probe
    if ($LASTEXITCODE -ne 0) { throw "Falha ao verificar GPU." }
    $gpu = Get-Content $Probe -Raw | ConvertFrom-Json
    if (-not $gpu.hip_ok) { throw "HIP indisponivel. Teste cancelado para evitar render em CPU." }
    $env:RBC_DEVICE = "HIP"
    $env:RBC_REQUIRE_GPU = "1"
    $tests = @(
        @{ shot="S02"; frame=250; name="01_amanhecer" },
        @{ shot="S02"; frame=305; name="02_risadas" },
        @{ shot="S02"; frame=350; name="03_partida" },
        @{ shot="S03"; frame=560; name="04_trabalho" },
        @{ shot="S03"; frame=600; name="05_faculdade" },
        @{ shot="S03"; frame=740; name="06_distancia" },
        @{ shot="S04"; frame=855; name="07_saudade" },
        @{ shot="S04"; frame=940; name="08_mensagem" },
        @{ shot="S05"; frame=1000; name="09_reconstrucao_inicio" },
        @{ shot="S05"; frame=1080; name="10_reconstrucao_fim" },
        @{ shot="S06"; frame=1150; name="11_reencontro" }
    )
    foreach ($t in $tests) {
        $env:RBC_SHOT = $t.shot
        $Dest = Join-Path $Out $t.name
        $Range = "$($t.frame)-$($t.frame)"
        Write-Host ("=== " + $t.name + " / " + $t.shot + " / frame " + $t.frame + " ===") -ForegroundColor Green
        & $Blender -b --python-exit-code 1 --python blender\render_shot.py -- s_phase05 --profile hybrid_test --frames $Range --out $Dest
        $code = $LASTEXITCODE
        $Png = Join-Path $Dest ("raw\frame_{0:D4}.png" -f $t.frame)
        if ($code -ne 0 -or -not (Test-Path $Png)) {
            $failed += "$($t.name) (exit $code)"
            Write-Warning "Falhou: $($t.name). Continuando os outros testes."
        } else {
            Copy-Item $Png (Join-Path $Out ($t.name + ".png"))
        }
    }
    if ($failed.Count -gt 0) { Write-Warning ("Falhas: " + ($failed -join ", ")) }
    Write-Host "Resultados: $Out"
} finally {
    Stop-Transcript | Out-Null
    Remove-Item Env:RBC_SHOT -ErrorAction SilentlyContinue
    Remove-Item Env:RBC_REQUIRE_GPU -ErrorAction SilentlyContinue
}
if ($failed.Count -gt 0) { exit 1 }
