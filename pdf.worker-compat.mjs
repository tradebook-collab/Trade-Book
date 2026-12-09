// Compatibility bootstrap for PDF.js 6.5.438 on browsers with older built-in APIs.
// The PDF.js worker module is loaded only after these methods exist in worker scope.
if(typeof Promise.withResolvers !== "function"){
  Object.defineProperty(Promise,"withResolvers",{configurable:true,writable:true,value:function(){let resolve,reject;const promise=new Promise((res,rej)=>{resolve=res;reject=rej;});return {promise,resolve,reject};}});
}
if(typeof Math.sumPrecise !== "function"){
  Object.defineProperty(Math,"sumPrecise",{configurable:true,writable:true,value:function(values){let sum=0,correction=0;for(const value of values){const next=sum+value;if(Math.abs(sum)>=Math.abs(value))correction+=(sum-next)+value;else correction+=(value-next)+sum;sum=next;}return sum+correction;}});
}
if(typeof Promise.try !== "function"){
  Object.defineProperty(Promise,"try",{configurable:true,writable:true,value:(callback,...args)=>new Promise((resolve,reject)=>{try{resolve(callback(...args));}catch(error){reject(error);}})});
}
if(typeof Uint8Array.prototype.toHex !== "function"){
  Object.defineProperty(Uint8Array.prototype,"toHex",{configurable:true,writable:true,value:function(){return Array.from(this,byte=>byte.toString(16).padStart(2,"0")).join("");}});
}
if(typeof Uint8Array.prototype.toBase64 !== "function"){
  Object.defineProperty(Uint8Array.prototype,"toBase64",{configurable:true,writable:true,value:function(){let binary="";for(let i=0;i<this.length;i+=32768)binary+=String.fromCharCode(...this.subarray(i,i+32768));return btoa(binary);}});
}
if(typeof Uint8Array.fromBase64 !== "function"){
  Object.defineProperty(Uint8Array,"fromBase64",{configurable:true,writable:true,value:function(value){const binary=atob(String(value).replace(/\s/g,""));const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes;}});
}
if(typeof Map.prototype.getOrInsertComputed !== "function"){
  Object.defineProperty(Map.prototype,"getOrInsertComputed",{configurable:true,writable:true,value:function(key,callback){if(this.has(key))return this.get(key);const value=callback(key);this.set(key,value);return value;}});
}
if(typeof Map.prototype.getOrInsert !== "function"){
  Object.defineProperty(Map.prototype,"getOrInsert",{configurable:true,writable:true,value:function(key,value){if(this.has(key))return this.get(key);this.set(key,value);return value;}});
}
await import("./pdf.worker.mjs");
