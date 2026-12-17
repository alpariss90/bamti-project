# Ouvre un .docx dans Word, met à jour le sommaire et les champs, enregistre, puis exporte en PDF.
# Usage : powershell -File finaliser.ps1 <chemin.docx>
param([string]$Chemin)
$Chemin = (Resolve-Path $Chemin).Path
$pdf = [System.IO.Path]::ChangeExtension($Chemin, '.pdf')
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Open($Chemin)
  foreach ($toc in $doc.TablesOfContents) { $toc.Update() }
  $doc.Fields.Update() | Out-Null
  foreach ($toc in $doc.TablesOfContents) { $toc.Update() }
  $doc.Save()
  $doc.ExportAsFixedFormat($pdf, 17)
  "pages : " + $doc.ComputeStatistics(2)
  $doc.Close()
} finally {
  $word.Quit()
}
"pdf : $pdf"
