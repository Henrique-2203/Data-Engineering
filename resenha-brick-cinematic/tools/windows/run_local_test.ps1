<#
Resenha Brick Cinematic - local test on Windows + AMD Radeon (HIP).

What it does (nothing is rendered in the cloud):
  1. finds Blender >= 5.0 and its bundled Python; installs Pillow into tools\windows\pydeps (no admin needed)
  2. checks FFmpeg (offers winget install)
  3. probes Cycles devices -> gpu_probe.json (stops if no HIP device, unless -AllowCPU)
  4. benchmark on the GPU (concept_01_quarto, 540x960, 16/32/64 samples + 256 reference)
  5. sample of the opening, t = 3.4-5.4 s, rendered twice with the same quality:
       atual_15fps   = Phase 04 technique (whole timeline at 15 fps)
       hibrido_30fps = approved hybrid technique (30 fps, camera continuous, characters on twos)
     + both MP4s with narration/SFX + a side-by-side comparison
  6. two FINAL frames (1080x1920, 64 samples) to compare with the cloud CPU times
  7. writes RELATORIO_LOCAL.md in the run folder
Every render is resumable: run the script again with -Run <folder> and finished frames are skipped.

Usage (from the repository folder, in PowerShell):
  .\tools\windows\RUN_LOCAL_TEST.bat
  .\tools\windows\RUN_LOCAL_TEST.bat -Blender "D:\Blender 5.3\blender.exe" -SkipBenchmark
#>
param(
  [string]$Blender = "",
  [string]$Run = "",
  [switch]$AllowCPU,
  [switch]$SkipBenchmark,
  [switch]$SkipFinal,
  [switch]$CompareCPU
)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $Root
function Step($m) { Write-Host "`n=== $m ===" -ForegroundColor Green }

# ---------------------------------------------------------------- 1. Blender + Python
Step "1/7 Blender"
if (-not $Blender) {
  $cands = @()
  foreach ($base in @("$env:ProgramFiles\Blender Foundation", "${env:ProgramFiles(x86)}\Steam\steamapps\common\Blender")) {
    if (Test-Path $base) { $cands += Get-ChildItem -Path $base -Recurse -Filter blender.exe -Depth 2 -ErrorAction SilentlyContinue }
  }
  $Blender = ($cands | Sort-Object { $_.VersionInfo.FileVersion } -Descending | Select-Object -First 1).FullName
}
if (-not $Blender -or -not (Test-Path $Blender)) { throw "Blender nao encontrado. Instale o Blender 5.x (blender.org) ou use -Blender <caminho\blender.exe>." }
$BDir = Split-Path $Blender
$VerDir = Get-ChildItem $BDir -Directory | Where-Object { $_.Name -match '^\d+\.\d+$' } | Sort-Object Name -Descending | Select-Object -First 1
if (-not $VerDir) { throw "Pasta de versao do Blender nao encontrada em $BDir" }
if ([version]$VerDir.Name -lt [version]"5.0") { throw "Blender $($VerDir.Name) encontrado; o projeto requer Blender 5.0 ou superior." }
$Py = Join-Path $VerDir.FullName "python\bin\python.exe"
Write-Host "Blender: $Blender ($($VerDir.Name))"; Write-Host "Python do Blender: $Py"
$Deps = Join-Path $Root "tools\windows\pydeps"
if (-not (Test-Path (Join-Path $Deps "PIL"))) {
  & $Py -m ensurepip --upgrade | Out-Null
  & $Py -m pip install --upgrade --target $Deps pillow
  if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar Pillow." }
}
$env:PYTHONPATH = $Deps     # for the standalone Python steps (assemble / report)

# ---------------------------------------------------------------- 2. FFmpeg
Step "2/7 FFmpeg"
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Write-Host "FFmpeg nao encontrado. Tentando instalar com winget (Gyan.FFmpeg)..."
  winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
  $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
  if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { throw "Instale o FFmpeg (winget install Gyan.FFmpeg) e abra um novo PowerShell." }
}
ffmpeg -version | Select-Object -First 1

# ---------------------------------------------------------------- run folder
if (-not $Run) { $Run = Join-Path $Root ("renders\local_tests\" + (Get-Date -Format "yyyyMMdd_HHmm")) }
New-Item -ItemType Directory -Force -Path $Run | Out-Null
Write-Host "Resultados em: $Run"
function Blend([string[]]$a) { & $Blender -b --python-exit-code 1 @a; if ($LASTEXITCODE -ne 0) { throw "Blender falhou: $($a -join ' ')" } }

# ---------------------------------------------------------------- 3. GPU probe
Step "3/7 GPU (HIP)"
Blend @("--python", "tools\windows\probe_gpu.py", "--", (Join-Path $Run "gpu_probe.json"))
$probe = Get-Content (Join-Path $Run "gpu_probe.json") -Raw | ConvertFrom-Json
if ($probe.hip_ok) { $env:RBC_DEVICE = "HIP"; Write-Host "HIP OK: $($probe.types.HIP | ForEach-Object { $_.name })" -ForegroundColor Green }
elseif ($AllowCPU) { $env:RBC_DEVICE = "CPU"; Write-Warning "Nenhuma GPU HIP encontrada: seguindo na CPU (-AllowCPU)." }
else { throw "Nenhuma GPU HIP encontrada. Atualize o driver AMD Adrenalin, confira Blender > Preferences > System > HIP, ou rode com -AllowCPU." }

# ---------------------------------------------------------------- 4. benchmark
if (-not $SkipBenchmark) {
  Step "4/7 Benchmark ($env:RBC_DEVICE)"
  Blend @("--python", "blender\bench\benchmark.py", "--", "--scene", "concept_01_quarto", "--res", "540", "--tests", "s16_dn,s32_dn,s64_dn", "--log", (Join-Path $Run "bench.jsonl"))
  if ($CompareCPU) {
    $dev = $env:RBC_DEVICE; $env:RBC_DEVICE = "CPU"
    Blend @("--python", "blender\bench\benchmark.py", "--", "--scene", "concept_01_quarto", "--res", "540", "--tests", "s32_dn", "--no-ref", "--log", (Join-Path $Run "bench.jsonl"))
    $env:RBC_DEVICE = $dev
  }
}

# ---------------------------------------------------------------- 5. animation sample: current vs hybrid
Step "5/7 Amostra de animacao: atual (15 fps) x hibrida (30 fps)"
$A = Join-Path $Run "atual_15fps"; $H = Join-Path $Run "hibrido_30fps"
Blend @("--python", "blender\render_shot.py", "--", "s01_opening", "--profile", "preview", "--frames", "52-82", "--out", $A)
Blend @("--python", "blender\render_shot.py", "--", "s01_opening", "--profile", "hybrid_test", "--frames", "103-163", "--out", $H)
& $Py src\utils\assemble.py $A --out (Join-Path $Run "atual_15fps.mp4"); if ($LASTEXITCODE -ne 0) { throw "assemble falhou (atual)" }
& $Py src\utils\assemble.py $H --out (Join-Path $Run "hibrido_30fps.mp4"); if ($LASTEXITCODE -ne 0) { throw "assemble falhou (hibrido)" }
# side by side; the 15 fps side is shown with duplicated frames (fps filter), never interpolated
ffmpeg -y -loglevel error -i (Join-Path $Run "atual_15fps.mp4") -i (Join-Path $Run "hibrido_30fps.mp4") `
  -filter_complex "[0:v]fps=30[a];[a][1:v]hstack=inputs=2[v]" -map "[v]" -map "1:a" `
  -c:v libx264 -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k (Join-Path $Run "comparacao_lado_a_lado.mp4")

# ---------------------------------------------------------------- 6. FINAL frames
if (-not $SkipFinal) {
  Step "6/7 Quadros FINAL (1080x1920, 64 amostras)"
  $F = Join-Path $Run "final_frames"
  Blend @("--python", "blender\render_shot.py", "--", "s01_opening", "--profile", "final", "--frames", "43-43", "--out", $F)
  Blend @("--python", "blender\render_shot.py", "--", "s01_opening", "--profile", "final", "--frames", "187-187", "--out", $F)
}

# ---------------------------------------------------------------- 7. report
Step "7/7 Relatorio"
& $Py tools\windows\make_report.py $Run
Write-Host "`nPronto. Abra: $Run\RELATORIO_LOCAL.md e os MP4 na mesma pasta." -ForegroundColor Green
