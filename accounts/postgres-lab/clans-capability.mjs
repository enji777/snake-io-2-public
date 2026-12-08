// In-process proof issued only after checking an opt-in native adapter.
const localAdapters=new WeakSet(), localScrimmageAdapters=new WeakSet();
export function brandLocalPostgresClanAdapter(adapter,{scrimmage=false}={}){
 localAdapters.add(adapter);
 if(scrimmage===true)localScrimmageAdapters.add(adapter);
 return adapter;
}
export function isLocalPostgresClanAdapter(adapter){
 return typeof adapter==='object'&&adapter!==null&&localAdapters.has(adapter);
}
export function isLocalPostgresClanScrimmageAdapter(adapter){
 return typeof adapter==='object'&&adapter!==null&&localScrimmageAdapters.has(adapter);
}
