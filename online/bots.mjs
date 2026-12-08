import {BASE_SPEED,steer} from './public/motion.js';
const OFFSETS=[0,.52,-.52,1.05,-1.05,1.65,-1.65,2.4,-2.4,Math.PI];
const sq=(x,y)=>x*x+y*y;
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
export function botTurn(bot,food,others,world,arena){
  let target={x:world.width/2,y:world.height/2},near=Infinity;
  for(const f of food){
    const d=sq(f.x-bot.x,f.y-bot.y);
    // Edge food is reachable but ranks lower than food with an escape route.
    const risk=Math.min(f.x,world.width-f.x,f.y,world.height-f.y)<55?4200:0;
    if(d+risk<near){target=f;near=d+risk;}
  }
  const want=Math.atan2(target.y-bot.y,target.x-bot.x);
  let best=bot.heading,value=-Infinity;
  for(const offset of OFFSETS){
    const angle=wrap(want+offset);let {x,y,heading,spin}=bot,risk=0;
    for(let i=0;i<4;i++){
      const next=steer(heading,spin,angle,.09,arena);heading=next.heading;spin=next.spin;
      x+=Math.cos(heading)*BASE_SPEED*.09;y+=Math.sin(heading)*BASE_SPEED*.09;
      const wall=Math.min(x,y,world.width-x,world.height-y);
      if(wall<42)risk+=(42-wall)*18;
      for(const q of others){
        if(!q.alive||q.id===bot.id||q.shield>0)continue;
        if(sq(q.x-x,q.y-y)<30**2)risk+=200;
        for(let j=3;j<q.body.length;j+=4){
          const p=q.body[j];if(sq(p.x-x,p.y-y)<20**2)risk+=90;
        }
      }
    }
    const score=-Math.hypot(target.x-x,target.y-y)-risk-Math.abs(wrap(angle-bot.heading))*3;
    if(score>value){value=score;best=angle;}
  }
  return best;
}
