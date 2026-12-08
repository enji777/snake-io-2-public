"""Render exact implementation in Chromium. Pixel-check the marker's direction."""
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright
from run import app

src=Path('online/public/client.js').read_text()
fragment=src[src.index('function minimap(view'):src.index('function canDrawArena(')]

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
    page=browser.new_page()
    page.goto(origin)
    result=page.evaluate("""(code)=>{
      const viewport={width:320,height:480},canvas=document.createElement('canvas'),worldW=1024,worldH=704;
      canvas.width=320;canvas.height=480;const ctx=canvas.getContext('2d',{willReadFrequently:true});
      const drawTrainingMapPortals=null,drawTrainingMapPickups=null,online=false;
      let minimapAnchor=0;
      const map=eval(code+'\\nminimap'),view={x:170,y:100,width:680,height:500,portrait:true};
      const read=(x,y)=>[...ctx.getImageData(x,y,1,1).data];
      const isGold=(pixel)=>pixel[0]>=250&&pixel[1]>=198&&pixel[1]<=214&&pixel[2]<125;
      const isCyan=(pixel)=>pixel[0]>=100&&pixel[0]<=140&&pixel[1]>=220&&pixel[2]>=238;
      function paint(own,watching=false){
        ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,320,480);minimapAnchor=0;
        map(view,own,false,true,null,null,null,null,watching);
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
      paint({x:worldW-6,y:worldH*.5,heading:0});
      let escaped=0;
      for(let xx=x+w;xx<320;xx++)if(isGold(read(xx,marker[1])))escaped++;
      paint(center);
      if(offsets.some(([u,v])=>isGold(read(marker[0]+u,marker[1]+v))))throw Error('missing heading guessed');
      if(escaped)throw Error('line left map');
      paint({...center,heading:Math.PI/2},true);
      const watched=offsets.map(([u,v])=>isCyan(read(marker[0]+u,marker[1]+v)));
      if(watched.filter(Boolean).length!==1||!watched[1]||offsets.some(([u,v])=>isGold(read(marker[0]+u,marker[1]+v))))
        throw Error('watched heading lost or not distinct');
      return {fourHeadings:found,insideBorder:true,noHeadingFallback:true,spectatorCyan:watched};
    }""",fragment)
    print(json.dumps({'chromium':browser.version,**result}))
