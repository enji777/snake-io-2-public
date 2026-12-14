"""Render the production speed icon to real Canvas without system emoji fonts."""
from os import environ
from playwright.sync_api import sync_playwright
from run import actor, app

with sync_playwright() as pw, app() as origin:
    for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
        with getattr(pw,kind).launch(executable_path=environ[key]) as browser, actor(browser,origin,width,True) as (page,events):
            data=page.evaluate("""async()=>{
              const {drawGameplayPickup,drawEndlessMapPickups}=await import('/visual.js');
              const canvas=document.createElement('canvas');
              canvas.width=160;canvas.height=80;
              const g=canvas.getContext('2d',{willReadFrequently:true});
              const measure=(cx,cy,r)=>{
                const positions=[];
                for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
                  const [r,gc,b,a]=g.getImageData(cx+dx,cy+dy,1,1).data;
                  if(r>=200&&gc>=176&&b<160&&a>=200)positions.push([dx,dy]);
                }
                return positions;
              };
              const texts=[],original=g.fillText;
              g.fillText=function(text,...args){texts.push(text);return original.call(this,text,...args)};
              drawGameplayPickup(g,{kind:'speed',x:30,y:32});
              drawEndlessMapPickups(g,{x:82,y:12,w:40,h:40,worldW:100,worldH:100},
                                    [{kind:'speed',x:50,y:50}]);
              const big=measure(30,32,9),small=measure(102,32,3);
              drawGameplayPickup(g,{kind:'double',x:135,y:32});
              return {big:big.length,small:small.length,texts,
                bigTop:big.some(p=>p[1]<=-5),bigBottom:big.some(p=>p[1]>=5),
                smallTop:small.some(p=>p[1]<0),smallBottom:small.some(p=>p[1]>0)};
            }""")
            assert data['texts']==['×2'] and data['big']>=50 and data['small']>=6,data
            assert data['bigTop'] and data['bigBottom'] and data['smallTop'] and data['smallBottom'],data
            assert not events
            print(kind,width,data,flush=True)
