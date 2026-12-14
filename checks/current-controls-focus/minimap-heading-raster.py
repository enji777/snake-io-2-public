"""Render exact implementation in Chromium. Pixel-check the marker's direction."""
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright
from run import app

src=Path('online/public/client.js').read_text()
fragment=src[src.index('function minimap(view'):src.index('function canDrawArena(')]

kind=os.getenv('QA_ENGINE','chromium')
exe=os.environ['QA_WEBKIT' if kind=='webkit' else 'CHROMIUM']
with sync_playwright() as pw,app() as origin,getattr(pw,kind).launch(executable_path=exe) as browser:
    page=browser.new_page()
    page.goto(origin)
    result=page.evaluate("""(code)=>{
      const viewport={width:320,height:480},canvas=document.createElement('canvas'),worldW=1024,worldH=704;
      canvas.width=320;canvas.height=480;const ctx=canvas.getContext('2d',{willReadFrequently:true});
      const drawTrainingMapPortals=null,drawTrainingMapPickups=null,online=false;
      let minimapAnchor=0;
      const map=eval(code+'\\nminimap'),view={x:170,y:100,width:680,height:500,portrait:true};
      const rects=[],strokeRect=ctx.strokeRect.bind(ctx);
      ctx.strokeRect=(...args)=>{rects.push([ctx.strokeStyle,...args]);strokeRect(...args);};
      const read=(x,y)=>[...ctx.getImageData(x,y,1,1).data];
      const isGold=(pixel)=>pixel[0]>=250&&pixel[1]>=198&&pixel[1]<=214&&pixel[2]<125;
      const isCyan=(pixel)=>pixel[0]>=100&&pixel[0]<=140&&pixel[1]>=220&&pixel[2]>=238;
      function paint(own,watching=false,camera=view,arena='night'){
        ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,320,480);minimapAnchor=0;
        rects.length=0;map(camera,own,false,true,null,null,null,null,watching,null,null,arena);
      }
      const x=213,y=11,w=96,h=64,center={x:512,y:352};
      const marker=[x+w/2,y+h/2];
      const offsets=[[5,0],[0,5],[-5,0],[0,-5]];
      const found=[];
      for(let i=0;i<4;i++){
        paint({...center,heading:i*Math.PI/2});
        const row=offsets.map(([u,v])=>isGold(read(marker[0]+u,marker[1]+v)));
        found.push(row);
        if(!row[i]||row.filter(Boolean).length!==1)throw Error('wrong painted heading '+JSON.stringify(row));
        if(read(...marker)[2]<180)throw Error('own position marker lost');
      }
      const isBright=(p)=>p[0]>=205&&p[1]>=235&&p[2]>=165&&p[3]===255;
      const edges=[{x:0,y:worldH/2,heading:Math.PI},{x:worldW,y:worldH/2,heading:0},
                   {x:worldW*.5,y:0,heading:-Math.PI/2},{x:worldW*.5,y:worldH,heading:Math.PI/2}];
      let escaped=0;
      for(let i=0;i<edges.length;i++){
        paint(edges[i]);
        const dot=[[x+4,marker[1]],[x+w-4,marker[1]],[marker[0],y+4],[marker[0],y+h-4]][i];
        if(!isBright(read(...dot)))throw Error('map edge pin lost '+i+' '+JSON.stringify(read(...dot)));
        const bounds=[x,y,x+w,y+h];
        for(let yy=y-4;yy<y+h+4;yy++)for(let xx=x-4;xx<x+w+4;xx++){
           if(xx>=bounds[0]&&yy>=bounds[1]&&xx<bounds[2]&&yy<bounds[3])continue;
           if(isGold(read(xx,yy))||isBright(read(xx,yy)))escaped++;
        }
      }
      paint(center);
      if(offsets.some(([u,v])=>isGold(read(marker[0]+u,marker[1]+v))))throw Error('missing heading guessed');
      if(escaped)throw Error('line left map');
      paint({...center,heading:Math.PI/2},true);
      const watched=offsets.map(([u,v])=>isCyan(read(marker[0]+u,marker[1]+v)));
      if(watched.filter(Boolean).length!==1||!watched[1]||offsets.some(([u,v])=>isGold(read(marker[0]+u,marker[1]+v))))
        throw Error('watched heading lost or not distinct');
      const full={x:0,y:0,width:worldW,height:worldH,portrait:true};
      paint(center,false,full,'ice');
      if(rects.length!==2)throw Error('map outline count changed');
      const [edge,frame]=rects;
      if(edge[0]!=='#77939e'||frame[0]!=='#b5e3ff'||
         frame[1]-edge[1]!==1||frame[2]-edge[2]!==1||
         frame[3]!==edge[3]-2||frame[4]!==edge[4]-2)throw Error('ice camera outside rim '+JSON.stringify(rects));
      paint(center);
      if(rects[1][0]!=='#a1f3bb')throw Error('night camera accent changed');
      return {fourHeadings:found,insideBorder:true,fourWallPins:true,noHeadingFallback:true,spectatorCyan:watched,
              cameraFrameInsideRim:true,arenaCameraAccent:true};
    }""",fragment)
    print(json.dumps({'engine':kind,'version':browser.version,**result}))
