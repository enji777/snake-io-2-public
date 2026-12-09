import test from 'node:test';
import assert from 'node:assert/strict';
import {nickAllowed,cleanNick,normalizeName} from '../nick-filter.mjs';

const blocked=['Хуй','х у й','XYЙ','хууууй','Х.У.Й','п1зда','Пи3да','pizda','Сука','С у к а','бля','Бля такая',
  'Еблан','ЁБАНЫЙ','f u c k','FUCK','fuckboy','BLYAT','suka','Mudak','пидор','гандон123','Hitler','шлюха'];
const allowed=['Змейка','Snake','Корабля','Барсук','Требую','Небо','Командир','Себастьян','Хлеб','Иней','Вихрь',
  'Player_7','Неон','Лёд','Ночной охотник','Sasha','Ксюша','Mint Rush','Бублик'];

test('запрещённые ники не проходят',()=>{
  for(const nick of blocked)assert.equal(nickAllowed(nick),false,nick);
});

test('обычные ники проходят',()=>{
  for(const nick of allowed)assert.equal(nickAllowed(nick),true,nick);
});

test('cleanNick заменяет запрещённый ник пустой строкой',()=>{
  assert.equal(cleanNick('Сука'),'');
  assert.equal(cleanNick('Змейка'),'Змейка');
  assert.equal(cleanNick(''),'');
  assert.equal(cleanNick(null),'');
});

test('ключ имени склеивает похожие варианты',()=>{
  assert.equal(normalizeName('Snake'),normalizeName('s n a k e'));
  assert.equal(normalizeName('Ѕnake'),normalizeName('snake'));
  assert.equal(normalizeName('Змей_ка'),normalizeName('змейка'));
  assert.notEqual(normalizeName('Змейка1'),normalizeName('Змейка2'));
});
