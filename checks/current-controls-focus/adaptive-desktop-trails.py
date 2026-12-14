"""One exact body-paint loop comparison; not a whole-game FPS benchmark."""
from pathlib import Path
from os import environ
from playwright.sync_api import sync_playwright
from run import app

def fragment(src):
    start=src.index("    let front=null,frontLabel='';")
    return src[start:src.index('    const focusLabel=front?',start)]

before=fragment(Path(environ['ORIGINAL_CLIENT']).read_text())
after=fragment(Path('online/public/client.js').read_text())
with sync_playwright() as pw, app() as origin:
    for kind,key in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser:
            page=browser.new_page();page.goto(origin)
            report=page.evaluate("""async ()=>{
              const {makeTrailVisibility}=await import('/visual.js');
              const trailVisible=makeTrailVisibility(),headNearView=()=>false;
              const snapshot={players:[
                {id:'self',alive:true,x:500,y:300,heading:0,body:[[480,300],[470,300],[460,320]],color:'#77ffaa'},
                {id:'outside',alive:true,x:35,y:70,heading:0,body:[[20,80],[50,95],[60,91]],color:'#ff88aa'},
                {id:'crossing',alive:true,x:20,y:290,heading:0,body:[[60,290],[280,280]],color:'#86c8ff'}
              ]};
              const session={id:'self'},ownDraw=null,ownPair=null,pair=null,watchedId=null,connected=true;
              const showBoost=false,arena='ice',quiet=true,drawSnakeFront=()=>{};
              function paint(code,cropped){
                const canvas=document.createElement('canvas'),wide=false,colors=[];
                const view=cropped?{x:180,y:140,width:640,height:400,portrait:false,adaptive:true}:
                  {x:0,y:0,width:1024,height:704,portrait:false};
                const effectView=cropped?view:null;
                canvas.width=view.width;canvas.height=view.height;
                const ctx=canvas.getContext('2d',{willReadFrequently:true});
                ctx.translate(-view.x,-view.y);
                const stroke=ctx.stroke.bind(ctx);
                ctx.stroke=()=>{colors.push(ctx.strokeStyle);return stroke();};
                if(code===0){__BODY_BEFORE__}else{__BODY_AFTER__}
                return {colors,pixels:ctx.getImageData(0,0,canvas.width,canvas.height).data};
              }
              const compare=(cropped)=>{
                const a=paint(0,cropped),b=paint(1,cropped);
                if(a.pixels.length!==b.pixels.length||a.pixels.some((x,i)=>x!==b.pixels[i]))
                  throw Error('visible body pixels changed');
                const expected=cropped?a.colors.filter((_,i)=>i!==2&&i!==3):a.colors;
                if(JSON.stringify(expected)!==JSON.stringify(b.colors))throw Error('wrong bodies culled');
                if(!b.colors.includes('#86c8ff'))throw Error('visible tail of an offscreen head was lost');
                return {beforeStrokes:a.colors.length,afterStrokes:b.colors.length,sameVisiblePixels:true};
              };
              return {cropped:compare(true),full:compare(false)};
            }""".replace("__BODY_BEFORE__",before).replace("__BODY_AFTER__",after))
            print(kind,report,flush=True)
