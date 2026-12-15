const skins=Object.freeze({
 mint:Object.freeze({name:'Мята',color:'#55f3a5',price:60}),
 sunset:Object.freeze({name:'Закат',color:'#ff916a',price:100}),
 nebula:Object.freeze({name:'Туманность',color:'#bea4ff',price:150}),
 lagoon:Object.freeze({name:'Лагуна',color:'#58dcff',price:70}),
 amber:Object.freeze({name:'Янтарь',color:'#ffe069',price:90}),
 rose:Object.freeze({name:'Пион',color:'#ff8ac4',price:85}),
lime:Object.freeze({name:'Лайм',color:'#c6ff4d',price:80}),
copper:Object.freeze({name:'Медь',color:'#e08a4f',price:110}),
cobalt:Object.freeze({name:'Кобальт',color:'#4f7dff',price:120}),
ruby:Object.freeze({name:'Рубин',color:'#ff4d6d',price:130}),
amethyst:Object.freeze({name:'Аметист',color:'#9b5cff',price:140}),
snow:Object.freeze({name:'Снег',color:'#eef6ff',price:160})
});
export const CATALOG=Object.freeze(Object.entries(skins).map(([id,skin])=>Object.freeze({id,...skin})));
export function skinFor(id){
 return typeof id==='string'&&Object.prototype.hasOwnProperty.call(skins,id)?skins[id]:null;
}
