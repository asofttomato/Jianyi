from PIL import Image, ImageDraw
im=Image.new("RGBA",(512,512))
d=ImageDraw.Draw(im)
d.rounded_rectangle((0,0,511,511),116,fill="#116759")
for y,c,dx in [(102,"#ffffff",0),(278,"#bcf0ce",32)]:
    for i in range(2):
        d.rounded_rectangle((90+dx,y+74*i,386+dx-98*i,y+74*i+44),22,fill=c)
d.polygon([(366,303),(386,350),(432,370),(386,390),(366,437),(346,390),(300,370),(346,350)],fill="#ffffff")
for n in [16,32,48,128]:im.resize((n,n),Image.Resampling.LANCZOS).save(f'static/{n}.png')