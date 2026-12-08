import test from 'node:test';
import assert from 'node:assert/strict';
import {makeGamePage} from '../unified/page.mjs';

test('both lobby variants offer three individually labeled native sound controls',()=>{
  const controls=[
    {id:'pref-mute',name:'Выключить звук',type:'checkbox'},
    {id:'pref-effects',name:'Громкость эффектов',type:'range',value:'55'},
    {id:'pref-music',name:'Громкость музыки',type:'range',value:'24'},
  ];
  for(const temporaryAccounts of [false,true]){
    const html=makeGamePage({temporaryAccounts}).toString();
    const settings=html.match(/<details class="quick-lesson game-options"[^>]*>([\s\S]*?)<\/details>/)?.[1];
    const sound=settings?.match(/<fieldset class="sound-options">([\s\S]*?)<\/fieldset>/)?.[1];
    assert.match(sound??'',/<legend>Звук<\/legend>/);
    for(const {id,name,type,value} of controls){
      assert.equal([...html.matchAll(new RegExp(`\\bid="${id}"`,'g'))].length,1,id);
      const label=[...sound.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)]
        .find(([,content])=>content.includes(`id="${id}"`))?.[1];
      assert.equal(label?.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim(),name);
      const input=label.match(/<input\b([^>]*)>/)[1];
      const attrs=Object.fromEntries([...input.matchAll(/([\w-]+)="([^"]*)"/g)]
        .map(([,key,value])=>[key,value]));
      assert.equal(attrs.id,id);
      assert.equal(attrs.type,type);
      // These controls are inside the join form but must not be submitted with it.
      assert.equal('name' in attrs,false);
      assert.doesNotMatch(input,/\b(disabled|readonly|hidden|tabindex)\b/);
      if(type==='range')assert.deepEqual([attrs.min,attrs.max,attrs.step,attrs.value],['0','100','1',value]);
    }
  }
});
