// Optional confirmation fields let older clients keep using server prices.
export function purchaseExpectations(data,accountId,fail){
 const {expectedAccount,expectedPrice}=data;
 if(expectedAccount!==undefined&&(!Number.isSafeInteger(expectedAccount)||expectedAccount<1)||
    expectedPrice!==undefined&&(!Number.isSafeInteger(expectedPrice)||expectedPrice<0))fail(400,'invalid_purchase');
 // Never use the expected account as the wallet ID. It is only an assertion.
 if(expectedAccount!==undefined&&expectedAccount!==accountId)fail(409,'purchase_account_changed');
 return expectedPrice;
}
export function purchasePriceError(expectedPrice,item,previous){
 if(previous){
  // Replay is tied to what was charged, not what the skin costs today.
  if(previous.item!==item.id||expectedPrice!==undefined&&expectedPrice!==-previous.delta)return 'purchase_key_conflict';
 }else if(expectedPrice!==undefined&&expectedPrice!==item.price)return 'price_changed';
 return null;
}
