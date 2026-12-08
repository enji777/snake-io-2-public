const skins=Object.freeze({
 mint:Object.freeze({name:'Мята',color:'#55f3a5',price:60}),
 sunset:Object.freeze({name:'Закат',color:'#ff916a',price:100}),
 nebula:Object.freeze({name:'Туманность',color:'#bea4ff',price:150}),
 lagoon:Object.freeze({name:'Лагуна',color:'#58dcff',price:70}),
 amber:Object.freeze({name:'Янтарь',color:'#ffe069',price:90}),
 rose:Object.freeze({name:'Пион',color:'#ff8ac4',price:85})
});
export const CATALOG=Object.freeze(Object.entries(skins).map(([id,skin])=>Object.freeze({id,...skin})));
export function skinFor(id){
 return typeof id==='string'&&Object.hasOwn(skins,id)?skins[id]:null;
}
