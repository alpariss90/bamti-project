# Exporte un .docx en plusieurs PDF de N pages (pour relecture) : <nom>-p01.pdf, <nom>-p09.pdf…
param([string]$Chemin, [int]$Taille = 8)
$Chemin = (Resolve-Path $Chemin).Path
$base = [System.IO.Path]::Combine([System.IO.Path]::GetDirectoryName($Chemin), 'relecture', [System.IO.Path]::GetFileNameWithoutExtension($Chemin))
New-Item -ItemType Directory -Force ([System.IO.Path]::GetDirectoryName($base)) | Out-Null
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Open($Chemin, $false, $true)
  $total = $doc.ComputeStatistics(2)
  for ($d = 1; $d -le $total; $d += $Taille) {
    $f = [Math]::Min($d + $Taille - 1, $total)
    $sortie = '{0}-p{1:D2}.pdf' -f $base, $d
    # 17 = PDF ; Range 3 = wdExportFromTo
    $doc.ExportAsFixedFormat($sortie, 17, $false, 0, 3, $d, $f)
    $sortie
  }
  $doc.Close($false)
} finally { $word.Quit() }
