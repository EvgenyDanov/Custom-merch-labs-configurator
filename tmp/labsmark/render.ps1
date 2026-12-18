Add-Type -AssemblyName PresentationCore
function Export-Mark($src,$name,$n,$size,$bg){
[xml]$xml=Get-Content $src -Raw
$v=[Windows.Media.DrawingVisual]::new()
$c=$v.RenderOpen()
if($bg){$c.DrawRectangle([Windows.Media.BrushConverter]::new().ConvertFromString($bg),$null,[Windows.Rect]::new(0,0,$n,$n))}
$c.PushTransform([Windows.Media.ScaleTransform]::new($n/$size,$n/$size))
$c.PushTransform([Windows.Media.TranslateTransform]::new(($size-1004)/2,($size-1004)/2))
foreach($p in $xml.svg.g.path){
$f=$p.fill
if(!$f){$f=switch($p.class){'fil1'{'#ffffff'} 'fil2'{'#2c2c2c'} default{'url'}}}
if($f.StartsWith("url")){$b=[Windows.Media.LinearGradientBrush]::new([Windows.Media.ColorConverter]::ConvertFromString('#FF8525'),[Windows.Media.ColorConverter]::ConvertFromString('#D00700'),90.0)}
else{$b=[Windows.Media.BrushConverter]::new().ConvertFromString($f)}
$c.DrawGeometry($b,$null,[Windows.Media.Geometry]::Parse($p.d))
}
$c.Pop();$c.Pop();$c.Close()
$r=[Windows.Media.Imaging.RenderTargetBitmap]::new($n,$n,96,96,[Windows.Media.PixelFormats]::Pbgra32)
$r.Render($v)
$e=[Windows.Media.Imaging.PngBitmapEncoder]::new()
$e.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($r))
$stream=[IO.File]::Create("$PWD/$name.png");$e.Save($stream);$stream.Close()
}
