// Only wrap an explicitly read-only GET client. Never replay entry/payment POSTs.
export function retryResetGet(get,onRetry=()=>{}){
 return async (...args)=>{
  try{return await get(...args);}
  catch(error){
   if(error?.cause?.code!=='ECONNRESET' && error?.code!=='ECONNRESET')throw error;
   onRetry(args[0]);
   return get(...args); // At most one new read; a second failure remains fatal.
  }
 };
}
