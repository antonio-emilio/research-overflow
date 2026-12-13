$ErrorActionPreference = 'Stop'
$archive = Join-Path $env:RUNNER_TEMP 'TinyTeX.zip'
# Kpathsea inspects each ancestor of its own executable. Keep it out of
# the private Actions workspace and never relax the ACL on the runner.
$dest = Join-Path ($env:SystemDrive + '\') ('RS-TeX-' + [guid]::NewGuid().ToString('N'))
Invoke-WebRequest -Uri 'https://github.com/rstudio/tinytex-releases/releases/download/v2026.12.04/TinyTeX-v2026.12.04.zip' -OutFile $archive
if ((Get-FileHash $archive).Hash -ne '9f9bcabca00fa0a776cb709c090176baf8cf1e210ec4cd23d13ead35ba24cf97') {
  throw 'TinyTeX archive checksum mismatch'
}
7z x $archive "-o$dest" -y | Out-Null
if ($LASTEXITCODE) { throw 'Cannot unpack TinyTeX' }
$engine = Get-ChildItem $dest -Filter pdflatex.exe -Recurse | Select-Object -First 1
if (!$engine) { throw 'Missing pdflatex' }
$env:RS_TEX = $engine.Directory.Parent.Parent.FullName
# Only the disposable compiler installation receives an additional read/execute ACL.
icacls $dest /grant '*S-1-15-2-1:(OI)(CI)(RX)'
if ($LASTEXITCODE) { throw 'Cannot provision read-only TeX access' }
cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --test latex windows_isolated_pdf -- --ignored --exact
if ($LASTEXITCODE) { throw 'AppContainer compilation failed' }
