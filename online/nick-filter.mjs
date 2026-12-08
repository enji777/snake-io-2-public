// Фильтр ников, игровых имён и названий комнат.
// Ловит мат, транслит, латиницу вместо кириллицы (XYЙ), цифры вместо букв (п1зда, пи3да),
// разделители (х.у.й, f u c k) и повторы (хууууй). Не трогает «корабля», «барсук», «требую».

// Похожие латинские буквы и цифры → кириллица (для русских корней).
const TO_CYR={a:'а',c:'с',s:'с','ѕ':'с','і':'и',e:'е',o:'о',p:'р',x:'х',y:'у',k:'к',m:'м',t:'т',h:'н',
  '0':'о','1':'и','3':'з','4':'ч','6':'б','@':'а','ё':'е'};
// Похожие кириллические буквы и цифры → латиница (для английских корней и транслита).
const TO_LAT={'ѕ':'s','і':'i','а':'a','с':'c','е':'e','ё':'e','о':'o','р':'p','х':'x','у':'y','к':'k','м':'m','т':'t','н':'h','в':'b',
  '0':'o','1':'i','3':'e','4':'a','5':'s','@':'a','$':'s','!':'i'};

// Корни, которые ищутся в любом месте строки.
const CYR_ANY=['хуй','хуе','хуя','хую','хули','пизд','пидор','пидар','пидр','бляд','блят','гандон','залуп',
  'мудак','мудил','шлюх','шалав','еблан','ебан','ебат','ебал','ебуч','уебок','уебищ','уеби','долбоеб','дроч','жоп',
  'гитлер','нацист'];
// Короткие корни — только в начале слова («корабля», «барсука», «требую» проходят).
const CYR_START=['бля','сука','суки','сучк','сучар','еб'];
const LAT_ANY=['huy','xyu','xuy','xyi','pizd','pidor','pidar','blyad','blyat','eblan','ebat','gandon','zalup',
  'mudak','fuck','shit','bitch','cunt','nigg','fagg','whore','pussy','hitler','nazi'];
const LAT_START=['suka','blya'];

const letters=/\p{L}/u;
const fold=(text,map)=>Array.from(text.normalize('NFKC').toLowerCase(),ch=>map[ch]??ch).join('');
const squeeze=s=>s.replace(/(.)\1+/gu,'$1');
const onlyLetters=s=>Array.from(s).filter(ch=>letters.test(ch)).join('');
const words=s=>s.split(/[^\p{L}]+/u).filter(Boolean);

function hits(text,map,any,start){
  const folded=fold(text,map);
  const whole=squeeze(onlyLetters(folded));
  if(any.some(root=>whole.includes(root)))return true;
  const starts=[whole,...words(folded).map(squeeze)];
  return starts.some(w=>start.some(root=>w.startsWith(root)));
}

export function nickAllowed(text){
  if(typeof text!=='string')return false;
  return !hits(text,TO_CYR,CYR_ANY,CYR_START)&&!hits(text,TO_LAT,LAT_ANY,LAT_START);
}

// Для ника в комнате: запрещённый ник превращается в пустую строку (сервер подставит «Змейка»).
export function cleanNick(text){
  return typeof text==='string'&&text&&nickAllowed(text)?text:'';
}

// Ключ уникальности игрового имени: «Snake», «Ѕnake» и «s n a k e» дают один ключ.
export function normalizeName(text){
  return Array.from(fold(String(text),TO_CYR)).filter(ch=>/[\p{L}\p{N}]/u.test(ch)).join('');
}
