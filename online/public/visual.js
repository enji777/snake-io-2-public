const TAU=Math.PI*2;
const FX_MS=420, MAX_FX=8;
const gems=['#ffd051','#ff75a9','#66e4ff','#b68aff','#aaf263'];
const palettes={
  night:{center:'#246457',middle:'#274264',edge:'#3e285c',dot:'#a2e8c02d',
    mark:'#a3f4bf4a',rim:'#89ffcd',rimShadow:'#15192e',corner:'#ffd187'},
  ice:{center:'#427caa',middle:'#345a95',edge:'#273a74',dot:'#c9f0ff32',
    mark:'#dcf5ff57',rim:'#8cecff',rimShadow:'#17274b',corner:'#dcfbff'}
};
function polygon(g,points){
  g.beginPath();
  points.forEach(([x,y],i)=>{if(i)g.lineTo(x,y);else g.moveTo(x,y);});
  g.closePath();
}
function terrainWash(g,x,y,w,h,angle,color){
  g.save();g.translate(x,y);g.rotate(angle);g.scale(w,h);
  const c=g.createRadialGradient(0,0,0,0,0,1);
  c.addColorStop(0,color);c.addColorStop(1,color.slice(0,7)+'00');
  g.fillStyle=c;g.fillRect(-1,-1,2,2);g.restore();
}
function paintNightTerrain(g,w,h){
  terrainWash(g,w*.14,h*.04,w*.70,h*.60,-.33,'#58efb746');
  terrainWash(g,w*.79,h*.76,w*.77,h*.71,-.41,'#be5dff78');
  terrainWash(g,w*.13,h*.94,w*.36,h*.30,.22,'#1ccbd143');
  // Broad, open bands form a canopy map, not solid barriers.
  for(let i=0;i<5;i++){
    const shift=i*27;
    g.beginPath();g.moveTo(-16,h*.16+shift);
    g.bezierCurveTo(w*.18,h*.035+shift,w*.31,h*.28+shift,w*.60,h*.12+shift);
    g.bezierCurveTo(w*.39,h*.36+shift,w*.23,h*.14+shift,-16,h*.24+shift);
    g.closePath();g.fillStyle=i%2?'#2a8e7c24':'#8af6bd15';g.fill();
    g.beginPath();g.moveTo(w+16,h*.68-shift);
    g.bezierCurveTo(w*.82,h*.63-shift,w*.76,h*.99-shift,w*.43,h+shift*.2);
    g.bezierCurveTo(w*.79,h*.90-shift,w*.81,h*.56-shift,w+16,h*.76-shift);
    g.closePath();g.fillStyle=i%2?'#a16ae236':'#d69dff28';g.fill();
  }
  g.lineWidth=1.6;g.strokeStyle='#90ffce54';g.beginPath();
  for(let i=0;i<13;i++){
    const sign=i%2?1:-1,x=w*(sign===1?.06:.94)+sign*(i%4)*19,y=h*(.12+i*.064);
    g.moveTo(x-sign*13,y+10);g.quadraticCurveTo(x,y-12,x+sign*17,y-15);
    g.moveTo(x,y-3);g.quadraticCurveTo(x-sign*5,y-12,x-sign*12,y-11);
    g.moveTo(x+sign*6,y-8);g.quadraticCurveTo(x+sign*11,y+2,x+sign*17,y-2);
  }
  g.stroke();
}
function paintGlacierTerrain(g,w,h){
  terrainWash(g,w*.36,h*.23,w*.64,h*.53,-.42,'#93ecff60');
  terrainWash(g,w*.83,h*.77,w*.53,h*.49,.3,'#ba9bff4e');
  terrainWash(g,w*.04,h*.94,w*.46,h*.36,.2,'#44e3ed51');
  const shards=[
    [[0,.09],[.28,0],[.47,.05],[.39,.27],[.18,.40],[0,.32]],
    [[0,.09],[.16,.11],[.39,.27],[.18,.40],[0,.32]],
    [[.16,.11],[.47,.05],[.39,.27]],
    [[1,.49],[.84,.46],[.67,.67],[.74,.81],[.57,1],[1,1]],
    [[1,.49],[.82,.64],[.74,.81],[1,1]],
    [[.82,.64],[.74,.81],[.57,1],[.89,1]]
  ];
  const fills=['#a6f1ff35','#66bffb32','#e0f7ff2b','#819bff36','#aadfff2c','#a689f132'];
  shards.forEach((shape,i)=>{
    polygon(g,shape.map(([x,y])=>[x*w,y*h]));
    g.fillStyle=fills[i];g.fill();
  });
  g.lineWidth=1.65;g.strokeStyle='#d9faff50';g.beginPath();
  for(let i=0;i<9;i++){
    const left=i<5,x=(left?.055:.785)*w+(i%3)*w*.04,y=h*(.12+i*.083),fl=left?1:-1;
    g.moveTo(x-fl*18,y-5);g.lineTo(x,y);g.lineTo(x+fl*23,y-13);g.lineTo(x+fl*36,y-12);
    g.moveTo(x,y);g.lineTo(x+fl*8,y+12);
  }
  g.stroke();
}
export function drawArena(g,w,h,arena){
  const ice=arena==='ice',tone=palettes[ice?'ice':'night'];
  const light=g.createRadialGradient(w*.49,h*.46,30,w*.48,h*.50,Math.max(w,h)*.70);
  light.addColorStop(0,tone.center);
  light.addColorStop(.58,tone.middle);
  light.addColorStop(1,tone.edge);
  g.fillStyle=light;g.fillRect(0,0,w,h);
  if(ice)paintGlacierTerrain(g,w,h);else paintNightTerrain(g,w,h);
  // Static art is baked into the cache. Nothing inside the outline is
  // a physical boundary, hazard or interactive power-up.
  g.fillStyle=tone.dot;g.beginPath();
  for(let y=28;y<h;y+=48){
    for(let x=28;x<w;x+=48){
      const size=((x+y)%5===0)?1.7:1.04;
      g.moveTo(x+size,y);g.arc(x,y,size,0,TAU);
    }
  }
  g.fill();
  g.lineWidth=8;g.strokeStyle=tone.rimShadow;g.strokeRect(4,4,w-8,h-8);
  g.lineWidth=2;g.strokeStyle=tone.rim;g.strokeRect(5,5,w-10,h-10);
  g.lineWidth=1;g.strokeStyle=tone.mark;g.strokeRect(12,12,w-24,h-24);
  g.strokeStyle=tone.corner;g.lineWidth=4;g.beginPath();
  for(const [x,y,dx,dy] of [[6,6,1,1],[w-6,6,-1,1],[6,h-6,1,-1],[w-6,h-6,-1,-1]]){
    g.moveTo(x+dx*40,y);g.lineTo(x+dx*10,y);g.lineTo(x,y+dy*10);g.lineTo(x,y+dy*40);
    g.moveTo(x+dx*52,y);g.lineTo(x+dx*58,y);
    g.moveTo(x,y+dy*52);g.lineTo(x,y+dy*58);
  }
  g.stroke();
}
export function drawFood(g,food,w,h,tints=null,clear=true){
  if(clear)g.clearRect(0,0,w,h);
  if(!food.length)return;
  const byTint=Array.from({length:gems.length},()=>[]);
  // Build the shared silhouette and classify the pellets in one scan.
  // Bucket order and input order within each color preserve overlap pixels.
  g.fillStyle='#142238';g.beginPath();
  let index=0;
  for(const point of food){
    const [x,y]=point,tint=tints?.[index++];
    const color=Number.isInteger(tint)&&tint>=0&&tint<gems.length?tint:Math.abs((x|0)+(y|0)*7)%gems.length;
    byTint[color].push(point);
    g.moveTo(x+6.6,y);g.arc(x,y,6.6,0,TAU);
  }
  g.fill();
  for(let i=0;i<gems.length;i++){
    if(!byTint[i].length)continue;
    g.fillStyle=gems[i];g.beginPath();
    for(const [x,y] of byTint[i]){
      g.moveTo(x+5,y);g.arc(x,y,5,0,TAU);
    }
    g.fill();
  }
  g.fillStyle='#fffbecdd';g.beginPath();
  for(const [x,y] of food){
    g.moveTo(x-.3,y-1.6);g.arc(x-1.5,y-1.6,1.2,0,TAU);
  }
  g.fill();
}
function wallImpactPoint(player,world){
  const w=world?.width,h=world?.height,{x,y}=player;
  if(![x,y,w,h].every(Number.isFinite)||w<32||h<32)return null;
  const nearest=[[x,'left'],[w-x,'right'],[y,'top'],[h-y,'bottom']].reduce((a,b)=>a[0]<=b[0]?a:b);
  if(nearest[0]>16)return null; // No usable wall location in an older frame.
  const wall=nearest[1];
  return {wall,x:wall==='left'?8:wall==='right'?w-8:Math.max(8,Math.min(w-8,x)),
    y:wall==='top'?8:wall==='bottom'?h-8:Math.max(8,Math.min(h-8,y))};
}
// Record only server-confirmed alive → eliminated, not disappearance or round reset.
export function collectImpacts(previous,players,now,reset=false,world=null){
  if(reset)previous.clear();
  const next=new Map(), impacts=[];
  for(const p of players){
    if(previous.has(p.id)&&!p.alive){
      const last=previous.get(p.id);
      const wall=p.defeat==='wall'?wallImpactPoint(p,world):null;
      impacts.push({x:last.x,y:last.y,color:last.color,at:now,...wall,
        ...(p.defeat==='snake'?{bodyHit:true}:{})});
    }
    if(p.alive)next.set(p.id,p);
  }
  return {next,impacts:impacts.slice(-MAX_FX)};
}
const impactRays=Array.from({length:6},(_,i)=>[Math.cos(i*TAU/6),Math.sin(i*TAU/6)]);
const wallImpactAngles=Object.freeze({left:0,right:Math.PI,top:Math.PI/2,bottom:-Math.PI/2});
const wallImpactRays=Object.fromEntries(Object.entries(wallImpactAngles).map(([wall,angle])=>[wall,
  [-1.25,-.68,0,.68,1.25].map(offset=>[Math.cos(angle+offset),Math.sin(angle+offset)])]));
// Bounds include the longest ray, stroke cap and antialiasing margin.
function effectOutside(view,x,y,pad){
  return view&&(x+pad<view.x||y+pad<view.y||x-pad>view.x+view.width||y-pad>view.y+view.height);
}
export function drawImpacts(g,effects,now,reduce,view=null){
  while(effects.length&&now-effects[0].at>=FX_MS)effects.shift();
  if(reduce||!effects.length)return;
  let drawing=false;
  for(const {x,y,color,at,wall,bodyHit} of effects){
    if(effectOutside(view,x,y,56))continue;
    const direction=Object.prototype.hasOwnProperty.call(wallImpactAngles,wall)?wallImpactAngles[wall]:null;
    const rays=direction===null?impactRays:wallImpactRays[wall];
    if(!drawing){g.save();g.lineCap='round';drawing=true;}
    const t=Math.max(0,(now-at)/FX_MS),r=9+t*32,fade=1-t;
    g.globalAlpha=fade*.85;g.strokeStyle=direction===null?color:'#ffad42';g.lineWidth=2;g.beginPath();
    if(direction===null)g.arc(x,y,r,0,TAU);
    else g.arc(x,y,r,direction-Math.PI/2,direction+Math.PI/2);
    g.stroke();
    g.globalAlpha=fade*.64;g.lineWidth=1.6;
    if(direction!==null)g.strokeStyle='#ffe0a2';
    else if(bodyHit)g.strokeStyle='#f6e8ff';
    g.beginPath();
    for(const [dx,dy] of rays){
      g.moveTo(x+dx*(r+3),y+dy*(r+3));
      g.lineTo(x+dx*(r+10),y+dy*(r+10));
    }
    g.stroke();
  }
  if(drawing)g.restore();
}
// Small pickup halos are tied to an increase in the authoritative score.
export function collectFoodBursts(previous,players,now,reset=false,ownId){
  if(reset)return [];
  const bursts=[];
  let own=null;
  for(const p of players){
    const old=previous.get(p.id);
    if(!p.alive||!old||!Number.isFinite(p.score)||!Number.isFinite(old.score)||p.score<=old.score)continue;
    const event={x:p.x,y:p.y,at:now,color:p.color};
    const delta=p.score-old.score;
    if(p.id===ownId&&Number.isSafeInteger(delta))own={...event,points:delta};
    else bursts.push(event);
  }
  return own?[...bursts.slice(-5),own]:bursts.slice(-6);
}
const pickupBurstMs=260,pickupNumberMs=480;
const pickupCorners=[[-1,-1],[1,-1],[-1,1],[1,1]];
export function drawFoodBursts(g,bursts,now,reduce,view=null){
  while(bursts.length&&now-bursts[0].at>=(bursts[0].points?pickupNumberMs:pickupBurstMs))bursts.shift();
  if(reduce||!bursts.length)return;
  let own=null;
  g.lineWidth=1.6;
  for(const item of bursts){
    const {x,y,at,color,points}=item,age=now-at;
    if(points&&age<pickupNumberMs)own=item;
    if(age>=pickupBurstMs||effectOutside(view,x,y,32))continue;
    const t=Math.max(0,age/pickupBurstMs),r=11+t*16;
    g.globalAlpha=(1-t)*.94;
    g.strokeStyle='#ffecac';g.beginPath();g.arc(x,y,r,0,TAU);g.stroke();
    g.fillStyle=color;g.beginPath();
    for(const [dx,dy] of pickupCorners){
      const px=x+dx*r*.72,py=y+dy*r*.72;
      g.moveTo(px+2.2,py);g.arc(px,py,2.2,0,TAU);
    }
    g.fill();
  }
  g.globalAlpha=1;
  if(!own)return;
  // At most one score label; another pickup replaces the previous label.
  const age=Math.max(0,now-own.at),y=own.y-24-14*age/pickupNumberMs;
  g.save();
  g.globalAlpha=Math.min(1,(pickupNumberMs-age)/160);
  g.font='bold 17px system-ui';g.textAlign='center';g.textBaseline='middle';
  g.lineJoin='round';g.lineWidth=3.5;g.strokeStyle='#20253b';g.fillStyle='#ffed9f';
  const label='+'+own.points;
  g.strokeText(label,own.x,y);g.fillText(label,own.x,y);
  g.restore();
}
const boostTones={
  night:{rim:'#f9a34f',core:'#fff2a1'},
  ice:{rim:'#328eec',core:'#d2fbff'}
};
function drawBoostWake(g,x,y,dx,dy,arena,own){
  const tone=boostTones[arena==='ice'?'ice':'night'],reach=own?33:26;
  g.save();g.lineCap='round';
  g.beginPath();
  for(let side=-1;side<=1;side+=2){
    g.moveTo(x-dx*13-dy*side*10,y-dy*13+dx*side*10);
    g.quadraticCurveTo(x-dx*22-dy*side*13,y-dy*22+dx*side*13,
      x-dx*reach-dy*side*12,y-dy*reach+dx*side*12);
  }
  // One fixed path, two strokes, no particles or animation queue.
  g.globalAlpha=own ? .63 : .54;g.lineWidth=5;g.strokeStyle=tone.rim;g.stroke();
  g.globalAlpha=.95;g.lineWidth=1.7;g.strokeStyle=tone.core;g.stroke();
  g.restore();
}
function drawQuietBoostCue(g,x,y,dx,dy,arena){
  // A fixed mark communicates the same action without long wakes,
  // flashing, timing or particles. The dark edge remains visible on Ice.
  const tone=boostTones[arena==='ice'?'ice':'night'];
  g.save();g.lineCap='round';g.lineJoin='round';g.beginPath();
  g.moveTo(x-dx*25+dy*5,y-dy*25-dx*5);
  g.lineTo(x-dx*21,y-dy*21);
  g.lineTo(x-dx*25-dy*5,y-dy*25+dx*5);
  g.lineWidth=4.5;g.strokeStyle='#132437';g.stroke();
  g.lineWidth=2;g.strokeStyle=tone.core;g.stroke();
  g.restore();
}
const focusLabelCache=new WeakMap();
export function drawFocusedSnakeLabel(g,head,label,view=null){
  if(!label||(!head?.own&&!head?.watched)||!Number.isFinite(head.x)||!Number.isFinite(head.y))return false;
  const max=120,font='bold 15px system-ui';
  g.save();g.font=font;g.textAlign='center';g.textBaseline='alphabetic';
  let cached=focusLabelCache.get(g);
  if(!cached||cached.label!==label){
    cached={label,width:Math.min(max,Math.ceil(g.measureText(label).width))};
    focusLabelCache.set(g,cached);
  }
  const {x,y}=head;
  let width=cached.width+14,left=x-width/2,top=y-41;
  if(view&&Number.isFinite(view.x)&&Number.isFinite(view.y)&&view.width>=26&&view.height>=44){
    // When the camera reaches an arena edge it cannot center the snake.
    // Keep the label inside the camera; use the other side of a top-edge head.
    const inset=3,minX=view.x+inset,minY=view.y+inset;
    width=Math.min(width,view.width-inset*2);
    left=Math.max(minX,Math.min(view.x+view.width-inset-width,x-width/2));
    top=Math.max(minY,Math.min(view.y+view.height-inset-20,top<minY?y+20:top));
  }
  g.fillStyle='#132437';g.strokeStyle=head.watched?'#7dedff':'#ffdd8a';g.lineWidth=1.2;
  g.beginPath();
  if(typeof g.roundRect==='function')g.roundRect(left,top,width,20,5);
  else g.rect(left,top,width,20);
  g.fill();g.stroke();
  g.fillStyle='#fff9eb';g.fillText(label,left+width/2,top+15,width<cached.width+14?width-14:max);g.restore();
  return {left:left-1,top:top-1,right:left+width+1,bottom:top+21};
}
const spawnRingArcs=Array.from({length:4},(_,i)=>i*Math.PI/2+.24);
export function drawHead(g,{x,y,heading,color,own,shield,boost,arena,watched,spawnShield},reduced){
  const theta=heading||0,dx=Math.cos(theta),dy=Math.sin(theta);
  if(boost){
    if(reduced)drawQuietBoostCue(g,x,y,dx,dy,arena);
    else drawBoostWake(g,x,y,dx,dy,arena,own);
  }
  g.fillStyle=color;g.strokeStyle='#25334c';g.lineWidth=2.4;
  g.beginPath();
  if(g.ellipse)g.ellipse(x,y,11.4,9.3,theta,0,TAU);else g.arc(x,y,10.5,0,TAU);
  g.fill();g.stroke();
  if(own||shield){
    g.strokeStyle=own?'#fff5b4':'#e0f7ff';g.lineWidth=own?1.9:1.3;
    g.beginPath();g.arc(x,y,13.2,0,TAU);g.stroke();
  }
  // The segmented aqua ring is a static state cue, not an animation.
  // Keep the normal gold own-head identity ring underneath it.
  if(own&&spawnShield===true){
    const r=17.4;
    g.strokeStyle='#7af7e7';g.lineWidth=1.7;g.beginPath();
    for(const angle of spawnRingArcs){
      g.moveTo(x+r*Math.cos(angle),y+r*Math.sin(angle));
      g.arc(x,y,r,angle,angle+Math.PI/2-.48);
    }
    g.stroke();
  }
  if(watched){
    g.strokeStyle='#7dedff';g.lineWidth=1.6;
    g.beginPath();g.arc(x,y,15.8,0,TAU);g.stroke();
  }
  g.fillStyle='#fffef5';g.beginPath();
  for(const side of [-1,1]){
    const ex=x+dx*4-side*dy*3.6,ey=y+dy*4+side*dx*3.6;
    g.moveTo(ex+2.7,ey);g.arc(ex,ey,2.7,0,TAU);
  }
  g.fill();
  g.fillStyle='#17263b';g.beginPath();
  for(const side of [-1,1]){
    const ex=x+dx*4.8-side*dy*3.6,ey=y+dy*4.8+side*dx*3.6;
    g.moveTo(ex+1.35,ey);g.arc(ex,ey,1.35,0,TAU);
  }
  g.fill();
}

// Strong silhouettes stay readable on both arenas, including reduce-effects.
export function drawMagnetPickup(g,{x,y},now,reduce,view=null){
  if(effectOutside(view,x,y,38))return;
  g.save();
  if(!reduce){
    const t=(now%1350)/1350,r=17+t*10;
    g.globalAlpha=(1-t)*.65;g.strokeStyle='#ffe6a1';g.lineWidth=1.5;
    g.beginPath();g.arc(x,y,r,0,TAU);g.stroke();g.globalAlpha=1;
  }
  g.fillStyle='#15364b';g.strokeStyle='#ffe6a1';g.lineWidth=2.4;
  g.beginPath();g.arc(x,y,15,0,TAU);g.fill();g.stroke();
  g.lineCap='butt';g.strokeStyle='#9dfbff';g.lineWidth=4;
  g.beginPath();g.moveTo(x-6,y-6);g.lineTo(x-6,y+1);
  g.quadraticCurveTo(x-6,y+7,x,y+7);
  g.quadraticCurveTo(x+6,y+7,x+6,y+1);g.lineTo(x+6,y-6);g.stroke();
  g.strokeStyle='#fff4c0';g.beginPath();g.moveTo(x-6,y-8);g.lineTo(x-6,y-4);
  g.moveTo(x+6,y-8);g.lineTo(x+6,y-4);g.stroke();
  g.restore();
}
export function drawMagnetAura(g,{x,y},now,reduce){
  g.save();
  const r=24+(reduce?0:2*Math.sin(now/175)),offset=reduce?0:(now%2000)/2000*TAU;
  g.strokeStyle='#102f44';g.lineWidth=3.6;
  g.beginPath();g.arc(x,y,r,0,TAU);g.stroke();
  g.strokeStyle='#9dfbff';g.lineWidth=2.3;g.lineCap='round';g.beginPath();
  for(let i=0;i<4;i++){
    const a=offset+i*TAU/4;
    g.moveTo(x+r*Math.cos(a),y+r*Math.sin(a));
    g.arc(x,y,r,a,a+.85);
  }
  g.stroke();g.restore();
}

export function drawBodyShieldPickup(g,{x,y},now,reduce,view=null){
  if(effectOutside(view,x,y,38))return;
  g.save();
  if(!reduce){
    const t=(now%1500)/1500;
    g.globalAlpha=(1-t)*.58;g.strokeStyle='#e7c2ff';g.lineWidth=1.5;
    g.beginPath();g.arc(x,y,17+t*9,0,TAU);g.stroke();g.globalAlpha=1;
  }
  g.fillStyle='#372650';g.strokeStyle='#e7c2ff';g.lineWidth=2.4;
  g.beginPath();g.arc(x,y,15,0,TAU);g.fill();g.stroke();
  g.fillStyle='#ae79e6';g.strokeStyle='#f3d9ff';g.lineWidth=1.8;g.lineJoin='round';
  g.beginPath();g.moveTo(x,y-8);g.lineTo(x+7,y-5);g.lineTo(x+6,y+2);
  g.quadraticCurveTo(x+5,y+6,x,y+9);g.quadraticCurveTo(x-5,y+6,x-6,y+2);
  g.lineTo(x-7,y-5);g.closePath();g.fill();g.stroke();
  g.beginPath();g.moveTo(x,y-4);g.lineTo(x,y+3);
  g.moveTo(x-2.8,y-.5);g.lineTo(x+2.8,y-.5);g.stroke();g.restore();
}
export function drawBodyShieldAura(g,{x,y},reduce){
  g.save();g.fillStyle=reduce?'#6c458313':'#af7af128';
  g.beginPath();g.arc(x,y,18,0,TAU);g.fill();
  g.strokeStyle='#2c254a';g.lineWidth=3.4;g.beginPath();g.arc(x,y,18,0,TAU);g.stroke();
  g.strokeStyle='#f3d9ff';g.lineWidth=1.8;g.lineCap='round';g.beginPath();
  for(let i=0;i<6;i++){
    const a=i*TAU/6;
    g.moveTo(x+18*Math.cos(a),y+18*Math.sin(a));g.arc(x,y,18,a,a+.62);
  }
  g.stroke();g.restore();
}
export function drawBodyShieldBreak(g,{x,y},remainingMs,reduce){
  g.save();
  const t=1-Math.max(0,Math.min(1,remainingMs/360)),r=reduce?26:24+11*t;
  g.globalAlpha=reduce?1:1-.55*t;
  g.strokeStyle='#ffb49a';g.lineWidth=2.4;g.lineCap='round';g.beginPath();
  for(let i=0;i<5;i++){
    const a=i*TAU/5+.18;
    g.moveTo(x+r*Math.cos(a),y+r*Math.sin(a));g.arc(x,y,r,a,a+.36);
    if(!reduce){
      g.moveTo(x+(r+3)*Math.cos(a+.46),y+(r+3)*Math.sin(a+.46));
      g.lineTo(x+(r+7)*Math.cos(a+.46),y+(r+7)*Math.sin(a+.46));
    }
  }
  g.stroke();g.restore();
}

const mapMagnet='#9dfbff',mapShield='#e7c2ff';
function mapPickupIcon(g,x,y,shield){
  g.beginPath();
  if(shield){
    g.moveTo(x,y-3.6);g.lineTo(x+3.5,y-2.4);g.lineTo(x+2.7,y+1.4);
    g.quadraticCurveTo(x+1.9,y+2.9,x,y+4);
    g.quadraticCurveTo(x-1.9,y+2.9,x-2.7,y+1.4);
    g.lineTo(x-3.5,y-2.4);g.closePath();
    g.fillStyle='#a971de';g.strokeStyle=mapShield;g.lineWidth=1;g.fill();
  }else{
    g.moveTo(x-2.8,y-3);g.lineTo(x-2.8,y+.3);
    g.quadraticCurveTo(x-2.8,y+3,x,y+3);
    g.quadraticCurveTo(x+2.8,y+3,x+2.8,y+.3);
    g.lineTo(x+2.8,y-3);g.strokeStyle=mapMagnet;g.lineWidth=1.7;
  }
  g.stroke();
}
export function drawTrainingTargetOutline(g,map,target){
 if(!g||!map||!target)return;
 const {x,y,w,h,worldW,worldH}=map,{x:px,y:py}=target;
 if(![x,y,w,h,worldW,worldH,px,py].every(Number.isFinite)||
    w<20||h<20||worldW<=0||worldH<=0||px<0||py<0||px>worldW||py>worldH)return;
 const inset=target.kind==='portal'?8:6;
 const sx=x+Math.min(w-inset,Math.max(inset,px/worldW*w));
 const sy=y+Math.min(h-inset,Math.max(inset,py/worldH*h));
 g.save();g.beginPath();g.rect(x+1,y+1,w-2,h-2);g.clip();
 g.beginPath();g.arc(sx,sy,7.3,0,TAU);
 g.lineWidth=3.2;g.strokeStyle='#14263a';g.stroke();
 g.lineWidth=1.5;g.strokeStyle='#ffe9a1';g.stroke();
 g.restore();
}
function mapPickupPoint(g,{x,y,w,h,worldW,worldH},pickup,shield){
  const px=pickup?.x,py=pickup?.y;
  if(!Number.isFinite(px)||!Number.isFinite(py)||px<0||px>worldW||py<0||py>worldH)return;
  const inset=6;
  const sx=x+Math.max(inset,Math.min(w-inset,px/worldW*w));
  const sy=y+Math.max(inset,Math.min(h-inset,py/worldH*h));
  g.fillStyle='#102131';g.beginPath();g.arc(sx,sy,5.2,0,TAU);g.fill();
  mapPickupIcon(g,sx,sy,shield);
}

// Called only for the active wide minimap. A stable legend explains the two
// outlines; a world marker exists only for an authoritative available item.
export function drawTrainingMapPickups(g,map,magnet,shield){
  if(!g||!map)return;
  const {x,y,w,h,worldW,worldH}=map;
  if(![x,y,w,h,worldW,worldH,x+w,y+h+20].every(Number.isFinite)||
     w<96||h<64||worldW<=0||worldH<=0)return;
  g.save();g.globalAlpha=1;g.lineCap='round';g.lineJoin='round';
  mapPickupPoint(g,map,magnet,false);mapPickupPoint(g,map,shield,true);
  const legendY=y+h+3,cx=x+(w-90)/2,cy=legendY+8.5;
  g.fillStyle='#102131f2';g.fillRect(x,legendY,w,17);
  g.strokeStyle='#77939e';g.lineWidth=1;g.strokeRect(x+.5,legendY+.5,w-1,16);
  mapPickupIcon(g,cx+7,cy,false);mapPickupIcon(g,cx+57,cy,true);
  g.font='700 10px system-ui';g.textAlign='left';g.textBaseline='middle';
  g.fillStyle=mapMagnet;g.fillText('Магнит',cx+14,cy,39);
  g.fillStyle=mapShield;g.fillText('Щит',cx+64,cy,24);
  g.restore();
}

const portalTones={
  a:{solid:'#ff9bde',dark:'#622858',edge:'#ffcaec',label:'А'},
  b:{solid:'#8eacff',dark:'#253882',edge:'#c1d1ff',label:'Б'}
};
export function portalColor(id){return portalTones[id]?.solid??null;}
function drawMapPortal(g,{x,y,w,h,worldW,worldH},gate,arrival){
  const tone=portalTones[gate.id],inset=8;
  const px=x+Math.max(inset,Math.min(w-inset,gate.x/worldW*w));
  const py=y+Math.max(inset,Math.min(h-inset,gate.y/worldH*h));
  if(arrival){
    g.lineWidth=1.4;g.strokeStyle='#fff2bd';
    g.beginPath();g.arc(px,py,7,0,TAU);g.stroke();
  }
  g.fillStyle=tone.dark;g.strokeStyle=tone.solid;g.lineWidth=1.2;
  g.beginPath();g.arc(px,py,5.1,0,TAU);g.fill();g.stroke();
  g.fillStyle='#fff7ff';g.fillText(tone.label,px,py+.2);
}

// A and B use their in-arena letters as well as colors, including on the
// smallest map. The caller owns arrival state; this HUD never animates it.
export function drawTrainingMapPortals(g,map,gates,arrivalId=null){
  if(!g||!map||!Array.isArray(gates))return;
  const {x,y,w,h,worldW,worldH}=map;
  if(![x,y,w,h,worldW,worldH,x+w,y+h].every(Number.isFinite)||
     w<96||h<64||worldW<=0||worldH<=0)return;
  let a=null,b=null;
  for(const gate of gates){
    if(!gate||(gate.id!=='a'&&gate.id!=='b')||
       !Number.isFinite(gate.x)||!Number.isFinite(gate.y)||
       gate.x<0||gate.x>worldW||gate.y<0||gate.y>worldH)continue;
    if(gate.id==='a')a??=gate;else b??=gate;
    if(a&&b)break;
  }
  if(!a&&!b)return;
  g.save();
  g.globalAlpha=1;g.font='800 9px system-ui';g.textAlign='center';g.textBaseline='middle';
  if(a)drawMapPortal(g,map,a,arrivalId==='a');
  if(b)drawMapPortal(g,map,b,arrivalId==='b');
  g.restore();
}
export function drawPortalGate(g,{id,x,y},now,reduce,view=null){
  if(effectOutside(view,x,y,38))return;
  const tone=portalTones[id];
  if(!tone)return;
  g.save();
  g.fillStyle=tone.dark;g.strokeStyle=tone.solid;g.lineWidth=2.8;
  g.beginPath();g.arc(x,y,22,0,TAU);g.fill();g.stroke();
  g.strokeStyle=tone.edge;g.lineWidth=1.6;
  g.beginPath();g.arc(x,y,16,0,TAU);g.stroke();
  if(!reduce){
    const angle=(now%2300)/2300*TAU*(id==='a'?1:-1);
    g.strokeStyle=tone.solid;g.lineWidth=2;g.lineCap='round';g.beginPath();
    for(let i=0;i<3;i++){
      const a=angle+i*TAU/3,r=26;
      g.moveTo(x+r*Math.cos(a),y+r*Math.sin(a));g.arc(x,y,r,a,a+.53);
    }
    g.stroke();
  }
  g.fillStyle='#fff7ff';g.font='800 16px system-ui';g.textAlign='center';g.textBaseline='middle';
  g.fillText(tone.label,x,y+.5);g.restore();
}
export function drawPortalArrival(g,{x,y},elapsed,reduce,view=null){
  if(elapsed<0||elapsed>=660||effectOutside(view,x,y,72))return;
  g.save();
  const t=elapsed/660,r=reduce?28:24+36*t;
  g.strokeStyle='#fff2bd';g.lineWidth=2.5;
  g.globalAlpha=reduce ? .9 : 1-.75*t;g.beginPath();g.arc(x,y,r,0,TAU);g.stroke();
  g.restore();
}

// Presentation only: distances are from the authoritative head in world units.
export function trainingEdge(own,width,height,previous=null){
 if(own?.alive!==true||![own.x,own.y,width,height].every(Number.isFinite)||
    width<=0||height<=0||own.x<0||own.y<0||own.x>width||own.y>height)return null;
 const distances={left:own.x,right:width-own.x,top:own.y,bottom:height-own.y};
 let near='left';
 for(const edge of ['right','top','bottom'])if(distances[edge]<distances[near])near=edge;
 // A wider exit band prevents flashing across frames, and a small deadband
 // at corners keeps the direction stable when both walls are almost as close.
 const retained=Object.prototype.hasOwnProperty.call(distances,previous)?distances[previous]:Infinity;
 if(retained<135&&retained<=distances[near]+16)return previous;
 if(Number.isFinite(retained)?distances[near]<135:distances[near]<=105)return near;
 return null;
}

// Decoded snapshot bodies are immutable. Reuse their bounds across paints,
// but never cull uncertain geometry. Only the decorative body draw is culled.
export function makeTrailVisibility(){
 const cache=new WeakMap();
 function bounds(points){
  if(!Array.isArray(points))return null;
  if(cache.has(points))return cache.get(points);
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const point of points){
   const x=point?.[0],y=point?.[1];
   if(!Number.isFinite(x)||!Number.isFinite(y)){cache.set(points,null);return null;}
   if(x<minX)minX=x;if(x>maxX)maxX=x;
   if(y<minY)minY=y;if(y>maxY)maxY=y;
  }
  const value={minX,minY,maxX,maxY};
  cache.set(points,value);return value;
 }
 return (x,y,trail,before,view)=>{
  const left=view.x,top=view.y,right=left+view.width,bottom=top+view.height;
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(left)||!Number.isFinite(top)||
     !Number.isFinite(right)||!Number.isFinite(bottom)||right<=left||bottom<=top)return true;
  const now=bounds(trail);
  if(!now)return true;
  let minX=Math.min(x,now.minX),minY=Math.min(y,now.minY),maxX=Math.max(x,now.maxX),maxY=Math.max(y,now.maxY);
  if(before){
   const old=bounds(before.body);
   if(!old||!Number.isFinite(before.x)||!Number.isFinite(before.y))return true;
   // An interpolated vertex is inside the union of both snapshots; a
   // shifted tail can also start at the previous head's position.
   minX=Math.min(minX,old.minX,before.x);minY=Math.min(minY,old.minY,before.y);
   maxX=Math.max(maxX,old.maxX,before.x);maxY=Math.max(maxY,old.maxY,before.y);
  }
  // Body outline radius is 10 world units. Allow extra raster/AA margin.
  const pad=16;
  return !(maxX<left-pad||minX>right+pad||maxY<top-pad||minY>bottom+pad);
 };
}

// Canvas text may pick different color emoji fonts even with the same
// CSS. Draw the speed marker as geometry on the arena and minimap.
const speedBoltPoints=[[.29,-1],[-.72,.21],[-.08,.21],[-.32,1],[.72,-.21],[.09,-.21]];
const speedBoltSvgPoints=speedBoltPoints.map(pair=>pair.join(',')).join(' ');
function paintSpeedBolt(g,x,y,unit){
  g.beginPath();
  const [firstX,firstY]=speedBoltPoints[0];
  g.moveTo(x+unit*firstX,y+unit*firstY);
  for(let i=1;i<speedBoltPoints.length;i++){
    const [dx,dy]=speedBoltPoints[i];
    g.lineTo(x+unit*dx,y+unit*dy);
  }
  g.closePath();g.fill();
}
export function makeSpeedBoltIcon(document){
  if(typeof document?.createElementNS!=='function')return null;
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  const polygon=document.createElementNS(ns,'polygon');
  svg.setAttribute('viewBox','-1 -1.15 2 2.3');
  svg.setAttribute('width','16');svg.setAttribute('height','16');
  svg.setAttribute('focusable','false');
  polygon.setAttribute('points',speedBoltSvgPoints);polygon.setAttribute('fill','currentColor');
  svg.append(polygon);
  return svg;
}

// Static silhouettes remain legible on both arenas at low effects.
export function drawGameplayPickup(g,{kind,x,y},view=null){
  if((kind!=='speed'&&kind!=='double')||effectOutside(view,x,y,22))return;
  g.save();
  const speed=kind==='speed',accent=speed?'#ffdb75':'#b4ffe1';
  const shield=speed?[[0,-19],[16,-9],[16,8],[0,19],[-16,8],[-16,-9]]:
    [[-10,-15],[10,-15],[16,-8],[16,8],[10,15],[-10,15],[-16,8],[-16,-8]];
  polygon(g,shield.map(([dx,dy])=>[x+dx,y+dy]));
  g.lineWidth=5;g.strokeStyle='#151a34';g.stroke();
  g.lineWidth=2;g.strokeStyle=accent;g.fillStyle=speed?'#332136':'#124549';g.fill();g.stroke();
  g.fillStyle=accent;
  if(kind==='speed')paintSpeedBolt(g,x,y,9);
  else{
   g.font='bold 15px system-ui';g.textAlign='center';g.textBaseline='middle';
   g.fillText('×2',x,y+1);
  }
  g.restore();
}


// Own snake only: short colored arcs distinguish a collected power from
// manual boost, without changing its outline or hiding its shield.
export function drawGameplayPowerAura(g,head,player,at,quiet=false){
 const speed=Number.isSafeInteger(player?.speedMs)&&player.speedMs>0;
 const double=Number.isSafeInteger(player?.doubleMs)&&player.doubleMs>0;
 if((!speed&&!double)||!Number.isFinite(head?.x)||!Number.isFinite(head?.y))return;
 const angle=Number.isFinite(head.heading)?head.heading:0;
 const sway=quiet||!Number.isFinite(at)?0:.17*Math.sin(at/170);
 g.save();g.globalAlpha=.88;g.lineCap='round';g.lineWidth=2.2;
 if(speed){
  g.strokeStyle='#ffde82';g.beginPath();g.arc(head.x,head.y,18,angle-.84+sway,angle+.84+sway);g.stroke();
 }
 if(double){
  g.strokeStyle='#b8f9c5';g.beginPath();g.arc(head.x,head.y,21,angle+Math.PI-.9-sway,angle+Math.PI+.9-sway);g.stroke();
 }
 g.restore();
}

// Read-only markers for the Endless map, using the existing pickup shapes.
export function drawEndlessMapPickups(g,map,bonuses){
 const {x,y,w,h,worldW,worldH}=map??{};
 if(!g||!Array.isArray(bonuses)||!bonuses.length||
    ![x,y,w,h,worldW,worldH].every(Number.isFinite)||w<24||h<24||worldW<=0||worldH<=0)return;
 const inset=7;
 let drawn=0;
 for(let i=0;i<bonuses.length&&i<8;i++){
  const bonus=bonuses[i];
  const {kind,x:px,y:py}=bonus??{};
  if((kind!=='magnet'&&kind!=='speed'&&kind!=='double')||
     !Number.isFinite(px)||!Number.isFinite(py)||px<0||py<0||px>worldW||py>worldH)continue;
  const mx=x+Math.min(w-inset,Math.max(inset,px/worldW*w));
  const my=y+Math.min(h-inset,Math.max(inset,py/worldH*h));
  g.save();g.globalAlpha=1;
  g.fillStyle='#192837';g.strokeStyle=kind==='magnet'?mapMagnet:kind==='speed'?'#ffde82':'#b8f9c5';g.lineWidth=1;
  g.beginPath();g.arc(mx,my,5.5,0,TAU);g.fill();g.stroke();
  if(kind==='magnet')mapPickupIcon(g,mx,my,false);
  else{
   g.fillStyle=g.strokeStyle;
   if(kind==='speed')paintSpeedBolt(g,mx,my,4);
   else{
    g.font='bold 8px system-ui';g.textAlign='center';g.textBaseline='middle';
    g.fillText('×2',mx,my+.5,10);
   }
  }
  g.restore();
  if(++drawn===2)break;
 }
}
