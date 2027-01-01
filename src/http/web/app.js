/*
The MIT License (MIT)

Copyright (c) 2024 [Motion](https://motion.dev) B.V.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
const impexMotion = (() => {
const exports = {}, module = { exports };
!function(t,e){"object"==typeof exports&&"undefined"!=typeof module?e(exports):"function"==typeof define&&define.amd?define(["exports"],e):e((t="undefined"!=typeof globalThis?globalThis:t||self).Motion={})}(this,function(t){"use strict";function e(t,e){-1===t.indexOf(e)&&t.push(e)}function n(t,e){const n=t.indexOf(e);n>-1&&t.splice(n,1)}const i=(t,e,n)=>n>e?e:n<t?t:n;const s={},o=t=>/^-?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(t),r=t=>"object"==typeof t&&null!==t,a=t=>/^0[^.\s]+$/u.test(t);function l(t){let e;return()=>(void 0===e&&(e=t()),e)}const c=t=>t,u=(...t)=>t.reduce((t,e)=>n=>e(t(n))),h=(t,e,n)=>{const i=e-t;return i?(n-t)/i:1};class d{constructor(){this.subscriptions=[]}add(t){return e(this.subscriptions,t),()=>this.remove(t)}remove(t){n(this.subscriptions,t)}notify(t,e,n){const i=this.subscriptions.length;if(i)if(1===i)this.subscriptions[0](t,e,n);else for(let s=0;s<i;s++){const i=this.subscriptions[s];i&&i(t,e,n)}}getSize(){return this.subscriptions.length}clear(){this.subscriptions.length=0}}const p=t=>1e3*t,m=t=>t/1e3,f=(t,e)=>e?t*(1e3/e):0,g=new Set;function y(t,e,n){t||g.has(e)||(console.warn(function(t,e){return e?`${t}. For more information and steps for solving, visit https://motion.dev/troubleshooting/${e}`:t}(e,n)),g.add(e))}const v=(t,e,n)=>{const i=e-t;return((n-t)%i+i)%i+t},x=(t,e,n)=>t*(3*(1-t)*((1-t)*e+t*n)+t*t);function w(t,e,n,i){return t===e&&n===i?c:s=>{let o=0,r=1,a=s;for(let e=0;;e++){a>=o&&a<=r||(a=(o+r)/2);const i=x(a,t,n)-s;if(i*i<1e-28||40===e)break;i>0?r=a:o=a,a-=1e-7*i/(x(a+1e-7,t,n)-s-i)}return x(a,e,i)}}const T=t=>e=>e<=.5?t(2*e)/2:(2-t(2*(1-e)))/2,b=t=>e=>1-t(1-e),S=w(.33,1.53,.69,.99),P=b(S),A=T(P),M=t=>t>=1?1:(t*=2)<1?.5*P(t):.5*(2-Math.pow(2,-10*(t-1))),E=t=>1-Math.sin(Math.acos(t)),V=b(E),k=T(E),D=w(.42,0,1,1),C=w(0,0,.58,1),R=w(.42,0,.58,1);const L=t=>Array.isArray(t)&&"number"!=typeof t[0];function j(t,e){return L(t)?t[v(0,t.length,e)]:t}const B=t=>Array.isArray(t)&&"number"==typeof t[0],O={linear:c,easeIn:D,easeInOut:R,easeOut:C,circIn:E,circInOut:k,circOut:V,backIn:P,backInOut:A,backOut:S,anticipate:M},I=t=>{if(B(t)){const[e,n,i,s]=t;return w(e,n,i,s)}return"string"==typeof t?O[t]:t},F={delta:0,timestamp:0,isProcessing:!1};let W;function N(){W=void 0}const U={now:()=>(void 0===W&&U.set(F.isProcessing||s.useManualTiming?F.timestamp:performance.now()),W),set:t=>{W=t,queueMicrotask(N)}},$=t=>Math.round(1e5*t)/1e5,z=t=>e=>"string"==typeof e&&e.startsWith(t),K=z("--"),Y=z("var(--"),X=t=>!!Y(t)&&G.test(t.split("/*")[0].trim()),G=/var\(--(?:[\w-]+\s*|[\w-]+\s*,(?:\s*[^)(\s]|\s*\((?:[^)(]|\([^)(]*\))*\))+\s*)\)$/iu;function q(t){return"string"==typeof t&&t.split("/*")[0].includes("var(--")}const H={test:t=>"number"==typeof t,parse:parseFloat,transform:t=>t},_={...H,transform:t=>i(0,1,t)},Z={...H,default:1},J=/-?(?:\d+(?:\.\d+)?|\.\d+)/gu;const Q=/^(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\((?:-?[\d.]+%?[,\s]+){2}-?[\d.]+%?\s*(?:[,/]\s*)?(?:\b\d+(?:\.\d+)?|\.\d+)?%?\))$/iu,tt=(t,e)=>n=>Boolean("string"==typeof n&&Q.test(n)&&n.startsWith(t)||e&&!function(t){return null==t}(n)&&Object.prototype.hasOwnProperty.call(n,e)),et=(t,e,n)=>i=>{if("string"!=typeof i)return i;const[s,o,r,a]=i.match(J);return{[t]:parseFloat(s),[e]:parseFloat(o),[n]:parseFloat(r),alpha:void 0!==a?parseFloat(a):1}},nt={...H,transform:t=>Math.round((t=>i(0,255,t))(t))},it={test:tt("rgb","red"),parse:et("red","green","blue"),transform:({red:t,green:e,blue:n,alpha:i=1})=>"rgba("+nt.transform(t)+", "+nt.transform(e)+", "+nt.transform(n)+", "+$(_.transform(i))+")"},st=(t,e,n)=>{const i=t.substring(1+e*n,1+(e+1)*n);return n>1?i:i+i};const ot={test:tt("#"),parse:function(t){const e=t.length>5?2:1,n=st(t,3,e);return{red:parseInt(st(t,0,e),16),green:parseInt(st(t,1,e),16),blue:parseInt(st(t,2,e),16),alpha:n?parseInt(n,16)/255:1}},transform:it.transform},rt=t=>({test:e=>"string"==typeof e&&e.endsWith(t)&&1===e.split(" ").length,parse:parseFloat,transform:e=>`${e}${t}`}),at=rt("deg"),lt=rt("%"),ct=rt("px"),ut=rt("vh"),ht=rt("vw"),dt=(()=>({...lt,parse:t=>lt.parse(t)/100,transform:t=>lt.transform(100*t)}))(),pt={test:tt("hsl","hue"),parse:et("hue","saturation","lightness"),transform:({hue:t,saturation:e,lightness:n,alpha:i=1})=>"hsla("+Math.round(t)+", "+lt.transform($(e))+", "+lt.transform($(n))+", "+$(_.transform(i))+")"},mt={test:t=>it.test(t)||ot.test(t)||pt.test(t),parse:t=>it.test(t)?it.parse(t):pt.test(t)?pt.parse(t):ot.parse(t),transform:t=>"string"==typeof t?t:t.hasOwnProperty("red")?it.transform(t):pt.transform(t),getAnimatableNone:t=>{const e=mt.parse(t);return e.alpha=0,mt.transform(e)}},ft=new RegExp(J.source),gt=new RegExp(/(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\((?:-?[\d.]+%?[,\s]+){2}-?[\d.]+%?\s*(?:[,/]\s*)?(?:\b\d+(?:\.\d+)?|\.\d+)?%?\))/giu.source,"i");const yt="number",vt="color",xt=/var\s*\(\s*--(?:[\w-]+\s*|[\w-]+\s*,(?:\s*[^)(\s]|\s*\((?:[^)(]|\([^)(]*\))*\))+\s*)\)|#[\da-f]{3,8}|(?:rgb|hsl)a?\((?:-?[\d.]+%?[,\s]+){2}-?[\d.]+%?\s*(?:[,/]\s*)?(?:\b\d+(?:\.\d+)?|\.\d+)?%?\)|-?(?:\d+(?:\.\d+)?|\.\d+)(?![a-z]*\()/giu;function wt(t){const e=t.toString();return ft.test(e)||gt.test(e)}function Tt(t){const e=t.toString(),n=[],i={color:[],number:[],var:[]},s=[];let o=0;const r=e.replace(xt,t=>(mt.test(t)?(i.color.push(o),s.push(vt),n.push(mt.parse(t))):t.startsWith("var(")?(i.var.push(o),s.push("var"),n.push(t)):(i.number.push(o),s.push(yt),n.push(parseFloat(t))),++o,"${}")).split("${}");return{values:n,split:r,indexes:i,types:s}}function bt({split:t,types:e}){const n=t.length;return i=>{let s="";for(let o=0;o<n;o++)if(s+=t[o],void 0!==i[o]){const t=e[o];s+=t===yt?$(i[o]):t===vt?mt.transform(i[o]):i[o]}return s}}const St=(t,e)=>{return"number"==typeof t?e?.trim().endsWith("/")?t:0:"number"==typeof(n=t)?0:mt.test(n)?mt.getAnimatableNone(n):n;var n};const Pt={test:function(t){return isNaN(t)&&"string"==typeof t&&(ft.test(t)||gt.test(t))},parse:function(t){return Tt(t).values},createTransformer:function(t){return bt(Tt(t))},getAnimatableNone:function(t){const e=Tt(t);return bt(e)(e.values.map((t,n)=>St(t,e.split[n])))}};function At(t,e,n){return n<0&&(n+=1),n>1&&(n-=1),n<1/6?t+6*(e-t)*n:n<.5?e:n<2/3?t+(e-t)*(2/3-n)*6:t}function Mt({hue:t,saturation:e,lightness:n,alpha:i}){t/=360,n/=100;let s=0,o=0,r=0;if(e/=100){const i=n<.5?n*(1+e):n+e-n*e,a=2*n-i;s=At(a,i,t+1/3),o=At(a,i,t),r=At(a,i,t-1/3)}else s=o=r=n;return{red:Math.round(255*s),green:Math.round(255*o),blue:Math.round(255*r),alpha:i}}function Et(t,e){return n=>n>0?e:t}const Vt=(t,e,n)=>t+(e-t)*n,kt=(t,e,n)=>{const i=t*t,s=n*(e*e-i)+i;return s<0?0:Math.sqrt(s)},Dt=[ot,it,pt];function Ct(t){const e=(n=t,Dt.find(t=>t.test(n)));var n;if(!e)return!1;let i=e.parse(t);return e===pt&&(i=Mt(i)),i}const Rt=(t,e)=>{const n=Ct(t),i=Ct(e);if(!n||!i)return Et(t,e);const s={...n};return t=>(s.red=kt(n.red,i.red,t),s.green=kt(n.green,i.green,t),s.blue=kt(n.blue,i.blue,t),s.alpha=Vt(n.alpha,i.alpha,t),it.transform(s))},Lt=new Set(["none","hidden"]);function jt(t,e){return Lt.has(t)?n=>n<=0?t:e:n=>n>=1?e:t}function Bt(t,e){return n=>Vt(t,e,n)}function Ot(t){return"number"==typeof t?Bt:"string"==typeof t?X(t)?Et:mt.test(t)?Rt:Wt:Array.isArray(t)?It:"object"==typeof t?mt.test(t)?Rt:Ft:Et}function It(t,e){const n=[...t],i=n.length,s=t.map((t,n)=>Ot(t)(t,e[n]));return t=>{for(let e=0;e<i;e++)n[e]=s[e](t);return n}}function Ft(t,e){const n={...t,...e},i={};for(const s in n)void 0!==t[s]&&void 0!==e[s]&&(i[s]=Ot(t[s])(t[s],e[s]));return t=>{for(const e in i)n[e]=i[e](t);return n}}const Wt=(t,e)=>{const n=Tt(t),i=Tt(e);return n.indexes.var.length===i.indexes.var.length&&n.indexes.color.length===i.indexes.color.length&&n.indexes.number.length>=i.indexes.number.length?Lt.has(t)&&!i.values.length||Lt.has(e)&&!n.values.length?jt(t,e):u(It(function(t,e){const n=[],i={color:0,var:0,number:0};for(let s=0;s<e.values.length;s++){const o=e.types[s],r=t.indexes[o][i[o]],a=t.values[r]??0;n[s]=a,i[o]++}return n}(n,i),i.values),bt(i)):Et(t,e)},Nt=/^(-?(?:\d+(?:\.\d*)?|\.\d+))([a-z%]*)$/iu;function Ut(t,e,n){if("number"==typeof t&&"number"==typeof e&&"number"==typeof n)return Vt(t,e,n);if("string"==typeof t&&"string"==typeof e){const n=function(t,e){const n=Nt.exec(t);if(!n)return;const i=Nt.exec(e);if(!i||n[2]!==i[2])return;const s=n[2],o=parseFloat(n[1]),r=parseFloat(i[1]);return t=>$(Vt(o,r,t))+s}(t,e);if(n)return n}return Ot(t)(t,e)}const $t=["setup","read","resolveKeyframes","preUpdate","update","preRender","render","postRender"];function zt(t,e,n={delta:0,timestamp:0,isProcessing:!1}){let i=!1,o=!0;const r=()=>i=!0,a=$t.reduce((t,e)=>(t[e]=function(t){let e,n=new Set,i=new Set,s=!1,o=!1;const r=new Set;let a={delta:0,timestamp:0,isProcessing:!1};function l(n){r.has(n)&&(i.add(n),t()),(e=n)(a)}const c={schedule:(t,o=!1,a=!1)=>{const l=a&&s,c=l?n:i;return o&&r.add(t),l&&t!==e&&c.delete(t),c.add(t),t},cancel:t=>{i.delete(t),r.delete(t)},process:t=>{if(a=t,s)return void(o=!0);s=!0;const r=n;n=i,i=r,n.forEach(l),n.clear(),e=void 0,s=!1,o&&(o=!1,c.process(t))}};return c}(r),t),{}),{setup:l,read:c,resolveKeyframes:u,preUpdate:h,update:d,preRender:p,render:m,postRender:f}=a,g=()=>{const r=s.useManualTiming,a=r?n.timestamp:performance.now();i=!1,r||(n.delta=o?1e3/60:Math.max(Math.min(a-n.timestamp,40),1)),n.timestamp=a,n.isProcessing=!0,l.process(n),c.process(n),u.process(n),h.process(n),d.process(n),p.process(n),m.process(n),f.process(n),n.isProcessing=!1,i&&e&&(o=!1,t(g))};return{schedule:$t.reduce((e,s)=>{const r=a[s];return e[s]=(e,s=!1,a=!1)=>(i||(i=!0,o=!0,n.isProcessing||t(g)),r.schedule(e,s,a)),e},{}),cancel:t=>{for(let e=0;e<$t.length;e++)a[$t[e]].cancel(t)},state:n,steps:a}}const{schedule:Kt,cancel:Yt,steps:Xt}=zt("undefined"!=typeof requestAnimationFrame?requestAnimationFrame:c,!0,F),Gt=t=>{const e=({timestamp:e})=>t(e);return{start:(t=!0)=>Kt.update(e,t),stop:()=>Yt(e),now:()=>F.isProcessing?F.timestamp:U.now()}},qt=(t,e,n=10)=>{let i="";const s=Math.max(Math.round(e/n),2);for(let e=0;e<s;e++)i+=Math.round(1e4*t(e/(s-1)))/1e4+", ";return`linear(${i.substring(0,i.length-2)})`},Ht=2e4;function _t(t,e=50,n=2e4,i){let s=0,o=t.next(s);for(i?.push(o.value);!o.done&&s<n;)s+=e,o=t.next(s),i?.push(o.value);return s>=n?1/0:s}function Zt(t,e=100,n){const{keyframes:i,velocity:s}=t,o=i&&i[i.length-1]-i[0],r=n({...t,velocity:s&&o?s*e/o:s,keyframes:[0,e]}),a=Math.min(_t(r),Ht);return{type:"keyframes",ease:t=>r.next(a*t).value/e,duration:m(a)}}const Jt=t=>t<0?1/Math.max(1+t,.05):Math.max(1-t,.05);function Qt(t,e){if(!(t>1))return 1;const n=Math.sqrt(t*t-1),i=t-n,s=t+n,o=2*n*Math.exp(-e)*(1+e);return ne(t=>s*Math.exp(-i*t)-i*Math.exp(-s*t)-o,t=>Math.exp(-s*t)-Math.exp(-i*t),e)/e}function te(t,e){return t*Math.sqrt(1-e*e)}const ee=12;function ne(t,e,n){let i=n;for(let n=1;n<ee;n++)i-=t(i)/e(i);return i}const ie=.001;const se=(t,e)=>(e?t>=0:t>0)&&t<1/0;function oe(t,e){if(se(t,e))return t}function re(t){const e=oe(t.stiffness),n=oe(t.damping,!0),s=oe(t.mass),o={...t,stiffness:e??100,damping:n??10,mass:s??1,isResolvedFromDuration:!1,isTimeDefined:void 0===(e??n??s)&&(void 0!==t.duration||void 0!==t.bounce)};if(o.isTimeDefined){if(t.visualDuration){const e=Jt(t.bounce||0),n=2*Math.PI/(1.2*t.visualDuration)*Qt(e,2*Math.PI/1.2);o.stiffness=n*n,o.damping=2*e*Math.sqrt(o.stiffness)}else Object.assign(o,function({duration:t=800,bounce:e=.3}){let n,s;const o=Jt(e);t=i(.01,10,m(t)),o<1?(n=e=>{const n=e*o,i=n*t,s=te(e,o),r=Math.exp(-i);return ie-n/s*r},s=e=>{const i=e*o*t,s=o*o*e*e*t,r=Math.exp(-i),a=te(e*e,o);return(-n(e)+ie>0?-1:1)*-s*r/a}):(n=e=>Math.exp(-e*t)*(e*t+1)-.001,s=e=>Math.exp(-e*t)*(t*t*-e));const r=ne(n,s,5/t),a=r*Qt(o,r*t),l=a*a;return{stiffness:l,damping:2*o*Math.sqrt(l),duration:p(t)}}(o)),o.isResolvedFromDuration=!0;se(o.stiffness)&&se(o.damping,!0)||(o.stiffness=100,o.damping=10)}return o}function ae(t=.3,e=.3){const n="object"!=typeof t?{visualDuration:t,keyframes:[0,1],bounce:e}:t,i=n.keyframes[0],s=n.keyframes[n.keyframes.length-1],o={done:!1,value:i},{stiffness:r,damping:a,mass:l,duration:c,isResolvedFromDuration:u,isTimeDefined:h}=re({...n}),d=t=>u?0:-m(t),f=a/(2*Math.sqrt(r*l)),g=m(Math.sqrt(r/l)),y=f*g,v={target:s,delta:s-i,velocity:d(n.velocity)||0,restSpeed:0,restDelta:0},x=()=>{const t=Math.abs(v.delta)<5;v.restSpeed=n.restSpeed||(t?.01:2),v.restDelta=n.restDelta||(t?.005:.5)};let w,T,b;if(x(),f<1){const t=te(g,f),e={A:0,sinC:0,cosC:0,t:-1,env:0,sin:0,cos:0};b=()=>{e.A=(v.velocity+y*v.delta)/t,e.sinC=y*e.A+v.delta*t,e.cosC=y*v.delta-e.A*t};const n=n=>{n!==e.t&&(e.t=n,e.env=Math.exp(-y*n),e.sin=Math.sin(t*n),e.cos=Math.cos(t*n))};w=t=>(n(t),v.target-e.env*(e.A*e.sin+v.delta*e.cos)),T=t=>(n(t),e.env*(e.sinC*e.sin+e.cosC*e.cos))}else if(1===f){w=t=>v.target-Math.exp(-g*t)*(v.delta+(v.velocity+g*v.delta)*t);const t={C:0};b=()=>{t.C=v.velocity+g*v.delta},T=e=>Math.exp(-g*e)*(g*t.C*e-v.velocity)}else{const t=g*Math.sqrt(f*f-1),e=y-t,n=y+t,i=t<1||h?1/0:300/t,s=(t,e)=>Math.exp(e>i?(y-t)*i-y*e:-t*e),o={S:0,F:0};b=()=>{const e=(v.velocity+y*v.delta)/t;o.S=(v.delta+e)/2,o.F=(v.delta-e)/2},w=t=>v.target-o.S*s(e,t)-o.F*s(n,t),T=t=>e*o.S*s(e,t)+n*o.F*s(n,t)}b();const S=u&&c||null,P={calculatedDuration:S,retarget:(t,e)=>{v.target=t[t.length-1],v.delta=v.target-t[0],v.velocity=d(e),n.restSpeed&&n.restDelta||x(),P.calculatedDuration=S,o.done=!1,b()},velocity:t=>p(T(t)),next:t=>{const e=w(t);if(u)o.done=t>=c;else{const n=p(T(t));o.done=Math.abs(n)<=v.restSpeed&&Math.abs(v.target-e)<=v.restDelta}return o.value=o.done?v.target:e,o},toString:()=>{const t=Math.min(_t(P),Ht),e=qt(e=>P.next(t*e).value,t,30);return t+"ms "+e}};return P}const le=Object.assign(ae,{applyToOptions:t=>{const e=Zt(t,100,ae);return t.ease=e.ease,t.duration=p(e.duration),t.type="keyframes",t}});function ce({keyframes:t,velocity:e=0,power:n=.8,timeConstant:i=325,bounceDamping:s=10,bounceStiffness:o=500,modifyTarget:r,min:a,max:l,restDelta:c=.5,restSpeed:u}){const h=t[0],d={done:!1,value:h},p=t=>void 0===a?l:void 0===l||Math.abs(a-t)<Math.abs(l-t)?a:l;let m=n*e;const f=h+m,g=r?r(f):f;g!==f&&(m=g-h);const y=t=>-m*Math.exp(-t/i),v=t=>{const e=y(t);d.done=Math.abs(e)<=c,d.value=d.done?g:t?g+e:h};let x,w;const T=t=>{var e;((e=d.value)<a||e>l)&&(x=t,w=le({keyframes:[d.value,p(d.value)],velocity:-y(t)/i*1e3,damping:s,stiffness:o,restDelta:c,restSpeed:u}))};return T(0),{calculatedDuration:null,next:t=>{let e=!1;return w||void 0!==x||(e=!0,v(t),T(t)),void 0!==x&&t>=x?w.next(t-x):(!e&&v(t),d)}}}function ue(t,e,{clamp:n=!0,ease:o,mixer:r}={}){const a=t.length;if(1===a)return()=>e[0];if(2===a&&e[0]===e[1])return()=>e[1];const l=t[0]===t[1];t[0]>t[a-1]&&(t=[...t].reverse(),e=[...e].reverse());const d=function(t,e,n){const i=[],o=s.mix||Ut,r=t.length-1;for(let s=0;s<r;s++){let r=n?.(t[s],t[s+1])||o(t[s],t[s+1]);if(e){const t=Array.isArray(e)?e[s]||c:e;r=u(t,r)}i.push(r)}return i}(e,o,r),p=d.length,m=n=>{if(l&&n<t[0])return e[0];let i=0;if(p>1)for(;i<t.length-2&&!(n<t[i+1]);i++);const s=h(t[i],t[i+1],n);return d[i](s)};return n?e=>m(i(t[0],t[a-1],e)):m}function he(t,e){const n=t[t.length-1];for(let i=1;i<=e;i++){const s=h(0,e,i);t.push(Vt(n,1,s))}}function de(t){const e=[0];return he(e,t.length-1),e}function pe(t,e){return t.map(t=>t*e)}function me(t,e){return t.map(()=>e||R).splice(0,t.length-1)}function fe({duration:t=300,keyframes:e,times:n,ease:i="easeInOut",mixer:o}){const r="number"==typeof e[0]?void 0:o,a=L(i)?i.map(I):I(i)||R,l={done:!1,value:e[0]};let c=-1;if(!r)for(let t=1;t<e.length;t++)if(e[t]!==e[t-1]){if(c>=0){c=-2;break}c=t-1}if(c>=0){const i=n&&n.length===e.length?n:de(e),o=i[c]*t,r=i[c+1]*t,u=e[c],h=e[c+1],d=Array.isArray(a)?a[c]:a,p=(s.mix||Ut)(u,h),m=e.length-2;return{calculatedDuration:t,next:e=>(l.value=c&&e<o?p(0):c<m&&(e>=r||!t)?"number"==typeof h?h:p(1):p(d(e>=r||!t?1:e<=o?0:(e-o)/(r-o))),l.done=e>=t,l)}}const u=ue(pe(n&&n.length===e.length?n:de(e),t),e,{ease:Array.isArray(a)?a:me(e,a),mixer:r});return{calculatedDuration:t,next:e=>(l.value=u(e),l.done=e>=t,l)}}function ge(t,e,n=0){return e<=0?n:t.velocity?t.velocity(e):function(t,e,n){const i=Math.max(e-5,0);return f(n-t(i),e-i)}(e=>t.next(e).value,e,t.next(e).value)}function ye(t,{repeat:e,repeatType:n="loop"},i,s=1){let o,r,a=0;for(let e=0;e<t.length;e++){const n=t[e];null!==n&&(a++||(o=n),r=n)}const l=s<0||e&&"loop"!==n&&e%2==1?0:a-1;return l&&void 0!==i?i:l?r:o}const ve={decay:ce,inertia:ce,tween:fe,keyframes:fe,spring:le};function xe(t){"string"==typeof t.type&&(t.type=ve[t.type])}const we=(t,e)=>e-t>40&&!s.useManualTiming?e:t;function Te(t,e){return{kind:t,animation:e,timestamp:U.now(),frameTimestamp:F.timestamp,frameIsProcessing:F.isProcessing}}function be(t,e,n){const i=globalThis.__MOTION_INSPECT__;if(i)try{i({...Te("animation-start",t),options:n?{...e,...n}:e})}catch{}}class Se{constructor(){this.isResolved=!1}get finished(){return this._finished||(this._finished=this.isResolved?Promise.resolve():new Promise(t=>{this._resolve=t})),this._finished}updateFinished(){this._finished=this._resolve=void 0,this.isResolved=!1}notifyFinished(){this.isResolved=!0,this._resolve?.()}then(t,e){return this.finished.then(t,e)}}const Pe=t=>t/100,Ae=t=>Math.round(1e4*t)/1e4;class Me extends Se{constructor(t){super(),this.state="idle",this.startTime=null,this.isStopped=!1,this.currentTime=0,this.holdTime=null,this.playbackSpeed=1,this.delayState={done:!1,value:void 0},this.stop=()=>{const{motionValue:t}=this.options,e=U.now();t&&t.updatedAt!==e&&this.tick(t.updatedAt=e),this.isStopped=!0,"idle"!==this.state&&(this.teardown(),this.options.onStop?.())},this.options=t,this.initAnimation(),this.play(),!1===t.autoplay&&this.pause(),be(this,this.options)}initAnimation(){const{options:t}=this;xe(t);const{type:e=fe,repeat:n=0,repeatDelay:i=0,repeatType:s,velocity:o=0}=t;let{keyframes:r}=t;const a=e||fe;this.mixKeyframes=void 0,a!==fe&&"number"!=typeof r[0]&&(this.mixKeyframes=u(Pe,t.mixer?.(r[0],r[1])||Ut(r[0],r[1])),r=[0,100]);const l=a(r===t.keyframes?t:{...t,keyframes:r});"mirror"===s&&(this.mirroredGenerator=a({...t,keyframes:[...r].reverse(),velocity:-o})),null===l.calculatedDuration&&(l.calculatedDuration=_t(l));const{calculatedDuration:c}=l;this.calculatedDuration=c,this.resolvedDuration=c+i,this.totalDuration=this.resolvedDuration*(n+1)-i,this.generator=l}updateTime(t){this.currentTime=this.holdTime??Math.round(t-this.startTime)*this.playbackSpeed}tick(t,e=!1){const{generator:n,totalDuration:i,calculatedDuration:s}=this;if(null===this.startTime)return n.next(0);const{delay:o=0,keyframes:r,type:a,onUpdate:l,finalKeyframe:c}=this.options;this.startTime===this.pendingStartTime&&(this.startTime=we(this.startTime,t)),this.pendingStartTime=void 0,this.speed>0?this.startTime=Math.min(this.startTime,t):this.speed<0&&(this.startTime=Math.min(t-i/this.speed,this.startTime)),e?this.currentTime=t:this.updateTime(t);const u=this.currentTime-o*(this.playbackSpeed>=0?1:-1),h=this.playbackSpeed>=0?u<0:u>i;this.currentTime=Math.max(u,0),"finished"===this.state&&null===this.holdTime&&(this.currentTime=i);const d=this.generate(this.currentTime,h);let{done:p}=d;h||(p=this.playbackSpeed>=0?s<1/0?this.currentTime>=i:p:this.currentTime<=0);const m=null===this.holdTime&&("finished"===this.state||"running"===this.state&&p);return m&&a!==ce&&(d.value=ye(r,this.options,c,this.speed)),l&&l(d.value),m&&this.finish(),d}at(t){return this.holdTime??Ae((t-this.startTime)*this.playbackSpeed)}sampleAt(t,e){const{options:n,totalDuration:i}=this,s=this.at(t)-(n.delay||0);return s>=i&&n.type!==ce?ye(n.keyframes,n,e?void 0:n.finalKeyframe):this.generate(Math.max(s,0),s<0).value}generate(t,e){const{generator:n,totalDuration:s,mixKeyframes:o,mirroredGenerator:r,resolvedDuration:a}=this,{keyframes:l,repeat:c,repeatType:u,repeatDelay:h}=this.options;let d,p=t,m=n;if(c){const e=Math.min(t,s)/a;let n=Math.floor(e),o=e%1;!o&&e>=1&&(o=1),1===o&&n--,n=Math.min(n,c+1);Boolean(n%2)&&("reverse"===u?(o=1-o,h&&(o-=h/a)):"mirror"===u&&(m=r)),p=i(0,1,o)*a}return e?(this.delayState.value=l[0],d=this.delayState):d=m.next(p),o&&!e&&(d.value=o(d.value)),d}get duration(){return m(this.calculatedDuration)}get iterationDuration(){return this.duration+m(this.options.delay??0)}get time(){return m(this.currentTime)}set time(t){"finished"===this.state&&this.updateFinished(),t=p(t),this.currentTime=t,null===this.startTime||null!==this.holdTime||0===this.playbackSpeed?this.holdTime=t:this.driver&&(this.startTime=this.driver.now()-t/this.playbackSpeed),this.driver?this.driver.start(!1):(this.startTime=0,this.state="paused",this.holdTime=t,this.tick(t))}getGeneratorVelocity(){return ge(this.generator,this.currentTime,this.options.velocity)}get speed(){return this.playbackSpeed}set speed(t){const e=this.playbackSpeed!==t;e&&this.driver&&this.updateTime(U.now()),this.playbackSpeed=t,e&&this.driver&&(this.time=m(this.currentTime))}play(){if(this.isStopped)return;const{driver:t=Gt,startTime:e}=this.options;this.driver||(this.driver=t(t=>this.tick(t))),this.options.onPlay?.();const n=this.driver.now();"finished"===this.state?(this.updateFinished(),this.startTime=n):null!==this.holdTime?this.startTime=n-this.holdTime/(this.playbackSpeed||1):this.startTime||(this.startTime=e??(this.pendingStartTime=n)),"finished"===this.state&&this.speed<0&&(this.startTime+=this.calculatedDuration),this.holdTime=null,this.state="running",this.driver.start()}pause(){this.state="paused",this.updateTime(U.now()),this.holdTime=this.currentTime}complete(){"running"!==this.state&&this.play(),this.state="finished",this.holdTime=null}finish(){this.notifyFinished(),this.teardown(),this.state="finished",this.options.onComplete?.()}cancel(){this.holdTime=null,this.startTime=0,this.tick(0),this.teardown(),this.options.onCancel?.()}teardown(){this.state="idle",this.driver?.stop(),this.driver=void 0,this.startTime=this.holdTime=null}sample(t){return this.startTime=0,this.tick(t,!0)}attachTimeline(t){return this.options.allowFlatten&&(this.options.type="keyframes",this.options.ease="linear",this.initAnimation()),this.driver?.stop(),t.observe(this)}}const Ee=new Set(["brightness","contrast","saturate","opacity"]);function Ve(t){const[e,n]=t.slice(0,-1).split("(");if("drop-shadow"===e)return t;const[i]=n.match(J)||[];if(!i)return t;const s=n.replace(i,"");let o=Ee.has(e)?1:0;return i!==n&&(o*=100),e+"("+o+s+")"}const ke=/\b([a-z-]*)\(.*?\)/gu,De={...Pt,getAnimatableNone:t=>{const e=t.match(ke);return e?e.map(Ve).join(" "):t}},Ce={...Pt,getAnimatableNone:t=>{const e=Pt.parse(t);return Pt.createTransformer(t)(e.map(t=>"number"==typeof t?0:"object"==typeof t?{...t,alpha:1}:t))}},Re={...H,transform:Math.round},Le={rotate:at,pathRotation:at,rotateX:at,rotateY:at,rotateZ:at,scale:Z,scaleX:Z,scaleY:Z,scaleZ:Z,skew:at,skewX:at,skewY:at,distance:ct,translateX:ct,translateY:ct,translateZ:ct,x:ct,y:ct,z:ct,perspective:ct,transformPerspective:ct,opacity:_,originX:dt,originY:dt,originZ:ct},je={borderWidth:ct,borderTopWidth:ct,borderRightWidth:ct,borderBottomWidth:ct,borderLeftWidth:ct,borderRadius:ct,borderTopLeftRadius:ct,borderTopRightRadius:ct,borderBottomRightRadius:ct,borderBottomLeftRadius:ct,width:ct,maxWidth:ct,height:ct,maxHeight:ct,top:ct,right:ct,bottom:ct,left:ct,inset:ct,insetBlock:ct,insetBlockStart:ct,insetBlockEnd:ct,insetInline:ct,insetInlineStart:ct,insetInlineEnd:ct,padding:ct,paddingTop:ct,paddingRight:ct,paddingBottom:ct,paddingLeft:ct,paddingBlock:ct,paddingBlockStart:ct,paddingBlockEnd:ct,paddingInline:ct,paddingInlineStart:ct,paddingInlineEnd:ct,margin:ct,marginTop:ct,marginRight:ct,marginBottom:ct,marginLeft:ct,marginBlock:ct,marginBlockStart:ct,marginBlockEnd:ct,marginInline:ct,marginInlineStart:ct,marginInlineEnd:ct,fontSize:ct,backgroundPositionX:ct,backgroundPositionY:ct,...Le,zIndex:Re,fillOpacity:_,strokeOpacity:_,numOctaves:Re},Be={...je,color:mt,backgroundColor:mt,outlineColor:mt,fill:mt,stroke:mt,borderColor:mt,borderTopColor:mt,borderRightColor:mt,borderBottomColor:mt,borderLeftColor:mt,filter:De,WebkitFilter:De,mask:Ce,WebkitMask:Ce},Oe=t=>Be[t],Ie=new Set([De,Ce]);let Fe,We,Ne;function Ue(t,e){if(t===Fe&&e===We)return Ne;let n=Oe(t);return Ie.has(n)||(n=Pt),Ne=n.getAnimatableNone?n.getAnimatableNone(e):void 0,Fe=t,We=e,Ne}function $e(t){for(let e=1;e<t.length;e++)t[e]??(t[e]=t[e-1])}const ze=t=>180*t/Math.PI,Ke=t=>{const e=ze(Math.atan2(t[1],t[0]));return Xe(e)},Ye={x:4,y:5,translateX:4,translateY:5,scaleX:0,scaleY:3,scaleZ:()=>1,scale:t=>(Math.abs(t[0])+Math.abs(t[3]))/2,rotate:Ke,rotateZ:Ke,skewX:t=>ze(Math.atan(t[1])),skewY:t=>ze(Math.atan(t[2])),skew:t=>(Math.abs(t[1])+Math.abs(t[2]))/2},Xe=t=>((t%=360)<0&&(t+=360),t),Ge=t=>Math.hypot(t[0],t[1]),qe=t=>Math.hypot(t[4],t[5]),He={x:12,y:13,z:14,translateX:12,translateY:13,translateZ:14,scaleX:Ge,scaleY:qe,scaleZ:t=>Math.hypot(t[8],t[9],t[10]),scale:t=>(Ge(t)+qe(t))/2,rotateX:t=>Xe(ze(Math.atan2(t[6],t[5]))),rotateY:t=>Xe(ze(Math.atan2(-t[2],t[0]))),rotateZ:Ke,rotate:Ke,skewX:t=>ze(Math.atan(t[4])),skewY:t=>ze(Math.atan(t[1])),skew:t=>(Math.abs(t[1])+Math.abs(t[4]))/2};function _e(t){return t.includes("scale")?1:0}function Ze(t,e){if(!t||"none"===t)return _e(e);const n=t.match(/^matrix(3d)?\(([-\d.e\s,]+)\)$/u);if(!n)return _e(e);const i=(n[1]?He:Ye)[e],s=n[2].split(",").map(t=>parseFloat(t));return"function"==typeof i?i(s):s[i]}const Je=(t,e)=>{const{transform:n="none"}=getComputedStyle(t);return Ze(n,e)},Qe=["transformPerspective","x","y","z","translateX","translateY","translateZ","scale","scaleX","scaleY","scaleZ","rotate","rotateX","rotateY","rotateZ","skew","skewX","skewY"],tn=(()=>new Set([...Qe,"pathRotation"]))(),en=t=>t===H||t===ct,nn=new Set(["x","y","z"]),sn=Qe.filter(t=>!nn.has(t));const on=new Set(["bottom","right"]);function rn(t,e,n,i,s,o){const r=parseFloat(t);if(!isNaN(r))return r;const{min:a,max:l}=e()[n],c=l-a;return"border-box"===o?c:c-parseFloat(i)-parseFloat(s)}const an=({transform:t})=>Ze(t,"x"),ln=({transform:t})=>Ze(t,"y"),cn={width:({width:t,paddingLeft:e="0",paddingRight:n="0",boxSizing:i},s)=>rn(t,s,"x",e,n,i),height:({height:t,paddingTop:e="0",paddingBottom:n="0",boxSizing:i},s)=>rn(t,s,"y",e,n,i),top:({top:t})=>parseFloat(t),left:({left:t})=>parseFloat(t),bottom:({top:t},e)=>{const{y:n}=e();return parseFloat(t)+(n.max-n.min)},right:({left:t},e)=>{const{x:n}=e();return parseFloat(t)+(n.max-n.min)},x:an,y:ln,translateX:an,translateY:ln},un=new Set;let hn=!1,dn=!1,pn=!1;function mn(){if(dn){const t=[],e=new Set,n=new Set;un.forEach(i=>{i.needsMeasurement&&(t.push(i),e.add(i.element),on.has(i.name)&&n.add(i.element))});const i=new Map;n.forEach(t=>{const e=function(t){const e=[];return sn.forEach(n=>{const i=t.getValue(n);if(void 0!==i){const t=i.get(),s=n.startsWith("scale")?1:0;if(t===s)return;e.push([n,t]),i.set(s)}}),e}(t);e.length&&(i.set(t,e),t.render())}),t.forEach(t=>t.measureInitialState()),e.forEach(t=>{t.render();const e=i.get(t);e&&e.forEach(([e,n])=>{t.getValue(e)?.set(n)})}),t.forEach(t=>t.measureEndState()),t.forEach(t=>{void 0!==t.suspendedScrollY&&window.scrollTo(0,t.suspendedScrollY)})}dn=!1,hn=!1,un.forEach(t=>t.complete(pn)),un.clear()}function fn(){un.forEach(t=>{t.readKeyframes(),t.needsMeasurement&&(dn=!0)})}function gn(){pn=!0,fn(),mn(),pn=!1}class yn{constructor(t,e,n,i,s,o=!1){this.state="pending",this.isAsync=!1,this.needsMeasurement=!1,this.unresolvedKeyframes=[...t],this.onComplete=e,this.name=n,this.motionValue=i,this.element=s,this.isAsync=o}scheduleResolve(){this.state="scheduled",this.isAsync?(un.add(this),hn||(hn=!0,Kt.read(fn),Kt.resolveKeyframes(mn))):(this.readKeyframes(),this.complete())}readKeyframes(){const{unresolvedKeyframes:t,name:e,element:n,motionValue:i}=this;if(null===t[0]){const s=i?.get(),r=t[t.length-1];if(void 0!==s)t[0]=s;else if(n&&e){const i=function(t,e,n){if("string"==typeof t){if(o(t)||a(t))return parseFloat(t);if(!Pt.test(t)&&Pt.test(n))return Ue(e,n)}return t??void 0}(n.readValue(e,r),e,r);void 0!==i&&(t[0]=i)}void 0===t[0]&&(t[0]=r),i&&void 0===s&&i.set(t[0])}$e(t)}setFinalKeyframe(){}measureInitialState(){}renderEndStyles(){}measureEndState(){}complete(t=!1){this.state="complete",this.onComplete(this.unresolvedKeyframes,this.finalKeyframe,t),un.delete(this)}cancel(){"scheduled"===this.state&&(un.delete(this),this.state="pending")}resume(){"pending"===this.state&&this.scheduleResolve()}}const vn=t=>t.startsWith("--");function xn(t,e,n){vn(e)?t.style.setProperty(e,n):t.style[e]=n}const wn={};function Tn(t,e){const n=l(t);return()=>wn[e]??n()}const bn=Tn(()=>void 0!==window.ScrollTimeline,"scrollTimeline"),Sn=Tn(()=>void 0!==window.ViewTimeline,"viewTimeline"),Pn=Tn(()=>{try{document.createElement("div").animate({opacity:0},{easing:"linear(0, 1)"})}catch(t){return!1}return!0},"linearEasing"),An=([t,e,n,i])=>`cubic-bezier(${t}, ${e}, ${n}, ${i})`,Mn={linear:"linear",ease:"ease",easeIn:"ease-in",easeOut:"ease-out",easeInOut:"ease-in-out",circIn:An([0,.65,.55,1]),circOut:An([.55,0,1,.45]),backIn:An([.31,.01,.66,-.59]),backOut:An([.33,1.53,.69,.99])};function En(t,e){return t?"function"==typeof t?Pn()?qt(t,e):"ease-out":B(t)?An(t):Array.isArray(t)?t.map(t=>En(t,e)||Mn.easeOut):Mn[t]:void 0}function Vn(t,e,n,{delay:i=0,duration:s=300,repeat:o=0,repeatType:r="loop",ease:a="easeOut",times:l}={},c=void 0){const u={[e]:n};l&&(u.offset=l);const h=En(a,s);Array.isArray(h)&&(u.easing=h);const d={delay:i,duration:s,easing:Array.isArray(h)?"linear":h,fill:"both",iterations:o+1,direction:"reverse"===r?"alternate":"normal"};return c&&(d.pseudoElement=c),t.animate(u,d)}function kn(t){return"function"==typeof t&&"applyToOptions"in t}function Dn({type:t,...e}){return kn(t)&&Pn()?t.applyToOptions(e):(e.duration??(e.duration=300),e.ease??(e.ease="easeOut"),e)}class Cn extends Se{constructor(t){if(super(),this.finishedTime=null,this.isStopped=!1,this.manualStartTime=null,!t)return;const{element:e,name:n,keyframes:i,pseudoElement:s,allowFlatten:o=!1,finalKeyframe:r,onComplete:a}=t;this.isPseudoElement=Boolean(s),this.allowFlatten=o,this.options=t;const l=Dn(t);this.animation=Vn(e,n,i,l,s),!1===l.autoplay&&this.animation.pause(),this.animation.onfinish=this.onFinish=()=>{if(this.animation.onfinish=null,this.finishedTime=this.time,!s){const t=ye(i,this.options,r,this.speed);this.updateMotionValue?.(t),xn(e,n,t),this.animation.cancel()}a?.(),this.notifyFinished()},be(this,t,l)}play(){this.isStopped||(this.manualStartTime=null,this.animation.onfinish=this.onFinish,this.animation.play(),"finished"===this.state&&this.updateFinished())}pause(){this.animation.pause()}complete(){this.isStopped||(this.animation.onfinish=this.onFinish),this.animation.finish?.()}cancel(){this.animation.onfinish=null;try{this.animation.cancel()}catch(t){}}stop(){this.isStopped||(this.isStopped=!0,"idle"!==this.state&&null===this.finishedTime&&(this.updateMotionValue?this.updateMotionValue():this.commitStyles(),this.isPseudoElement||this.cancel()))}commitStyles(){const t=this.options?.element;!this.isPseudoElement&&t?.isConnected&&this.animation.commitStyles?.()}get duration(){const t=this.animation.effect?.getComputedTiming?.().duration||0;return m(Number(t))}get iterationDuration(){const{delay:t=0}=this.options||{};return this.duration+m(t)}get time(){return m(Number(this.animation.currentTime)||0)}set time(t){const e=null!==this.finishedTime;this.manualStartTime=null,this.finishedTime=null,this.animation.currentTime=p(t),e&&(this.animation.pause(),this.updateFinished())}get speed(){return this.animation.playbackRate}set speed(t){t<0&&(this.finishedTime=null),this.animation.playbackRate=t}get state(){return null!==this.finishedTime?"finished":this.animation.playState}get startTime(){return this.manualStartTime??Number(this.animation.startTime)}set startTime(t){this.manualStartTime=this.animation.startTime=t}attachTimeline({timeline:t,onAttach:e,observe:n}){return this.allowFlatten&&this.animation.effect?.updateTiming({easing:"linear"}),this.animation.onfinish=this.onFinish=null,t&&bn()?(this.animation.timeline=t,e?.(this.animation),c):n(this)}}const Rn={anticipate:M,backInOut:A,circInOut:k};function Ln(t){"string"==typeof t.ease&&t.ease in Rn&&(t.ease=Rn[t.ease])}class jn extends Cn{constructor(t){Ln(t),xe(t),super(t),void 0!==t.startTime&&!1!==t.autoplay&&(this.startTime=t.startTime),this.options=t}elapsed(){return"running"===this.state?(U.now()-this.startTime)*this.speed:1e3*this.time}sample(t){if(!this.sampler){const{motionValue:t,onUpdate:e,onComplete:n,onPlay:i,onStop:s,element:o,...r}=this.options;this.sampler=new Me({...r,autoplay:!1}),this.sampler.stop()}return this.sampler.sample(Math.max(0,t)).value}liveValue(){const{state:t}=this;if("running"===t||"paused"===t)return this.sample(this.elapsed())}updateMotionValue(t){const{motionValue:e,element:n,name:s}=this.options;if(!e)return;if(void 0!==t)return void e.set(t);const{speed:o}=this,r=this.elapsed(),a="running"===this.state&&o?i(0,10,r):0,l=this.sample(r);n&&s&&xn(n,s,l),e.setWithVelocity(this.sample(r-a*Math.sign(o)),l,a/Math.abs(o||1))}}const Bn=(t,e)=>"zIndex"!==e&&(!("number"!=typeof t&&!Array.isArray(t))||!("string"!=typeof t||!Pt.test(t)&&"0"!==t||t.startsWith("url(")));function On(t){t.duration=0,t.type="keyframes"}const In=new Set(["opacity","clipPath","filter","transform"]),Fn=/^(?:oklch|oklab|lab|lch|color|color-mix|light-dark)\(/;const Wn=({mixer:t,keyframes:e})=>t&&"number"!=typeof e[0]&&e.some((n,i)=>i&&t(e[i-1],n)),Nn=new Set(["color","backgroundColor","outlineColor","fill","stroke","borderColor","borderTopColor","borderRightColor","borderBottomColor","borderLeftColor"]),Un=()=>!s.useManualTiming&&Object.hasOwnProperty.call(Element.prototype,"animate");function $n(t){const{motionValue:e,name:n,repeatDelay:i,repeatType:s,damping:o,type:r,keyframes:a}=t;if(!n||!In.has(n)&&!Nn.has(n))return!1;const l=e?.owner?.current;if(!(l instanceof HTMLElement||l instanceof SVGElement))return!1;const{onUpdate:c,transformTemplate:u}=e.owner.getProps();return Un()&&(In.has(n)||Nn.has(n)&&function(t){for(let e=0;e<t.length;e++)if("string"==typeof t[e]&&Fn.test(t[e]))return!0;return!1}(a))&&("transform"!==n||!u)&&!c&&!i&&"mirror"!==s&&0!==o&&"inertia"!==r&&!Wn(t)}const zn=(t,e)=>e&&"number"==typeof t?e.transform(t):t,Kn={x:"translateX",y:"translateY",z:"translateZ",transformPerspective:"perspective"},Yn=Qe.length,Xn={},Gn=(t,e,n=zn(e,Le[t]))=>(Xn[t]||(Xn[t]=(Kn[t]||t)+"("))+n+")",qn=(t,e)=>("number"==typeof e?e:parseFloat(e))===(t.startsWith("scale")?1:0);function Hn(t,e,n){let i="";for(let s=0;s<Yn;s++){const o=Qe[s],r=t[o];if(void 0===r)continue;const a=n&&(e[o]=zn(r,je[o]));qn(o,r)||(i+=Gn(o,r,a||void 0)+" ")}const s=t.pathRotation;return s&&(i+=Gn("rotate",s)),i=i.trim(),n?n(e,i):i||"none"}const _n=new WeakMap,Zn=.001,Jn=100,Qn=new Set(["linear","easeIn","easeOut","easeInOut"]),ti=new WeakMap,ei=(t,e)=>Math.min(200,Math.max(2,Math.ceil((e-t)/10))),ni=(t,e)=>Math.abs(t-e)<=.001,ii=(t,e)=>t-e,si=(t,e,n)=>de(Array(n+1)).map(n=>Vt(t,e,n)),oi=t=>t.motionValue.owner,ri=t=>_n.get(t),ai=({state:t})=>"idle"===t||"finished"===t,li=(t,e)=>t.latestValues?t.latestValues[e]:t.getValue(e)?.get();class ci{constructor(t,e,n,i){this.element=t,this.update=e,this.makeDriver=n,this.animation=i}get js(){return this.driver||(this.driver=this.makeDriver(this.update))}now(){return this.driver||this.makeDriver!==Gt?this.js.now():F.isProcessing?F.timestamp:U.now()}start(t=!0){const e=ri(this.element);!e||e.isJS?this.js.start(t):e.schedule(!1,!t)}stopJS(){this.driver?.stop()}stop(){this.stopJS();const t=ri(this.element);t&&!t.isFinishing&&t.release(this.animation)}}let ui,hi;class di extends Me{constructor(t){const e=oi(t).current,{driver:n=Gt}=t;let i;const s=function(t){const e=oi(t),{onUpdate:n,transformTemplate:i}=e.getProps();return!(t.isHandoff||n||t.hasOnUpdate||i||"inertia"===t.type||"none"!==(li(e,"transform")||"none")||li(e,"pathRotation")||e.projection?.isProjecting()||Wn(t))}(t);t.driver=t=>new ci(e,t,n,i),super(t),i=this;const o=this.driver;o&&(o.animation=this),this.canAccelerate=s;const{stop:r}=this;this.stop=()=>{this.isAccelerated()&&this.sync(),r()}}offsets(){const{keyframes:t,times:e}=this.options;return e||(this.offsetsOf!==t&&(this.offsetsOf=t,this.cachedOffsets=de(t)),this.cachedOffsets)}get group(){return ri(oi(this.options).current)}get js(){return this.driver?.js}stopJS(){this.driver?.stopJS()}get name(){return this.options.name}timing(){const{startTime:t,speed:e,totalDuration:n}=this,{delay:i=0,repeatType:s}=this.options;return null!==this.holdTime?[1/0,0]:n===1/0?[t+i/e,this.resolvedDuration*("loop"===s?1:2)/e||1]:[t+(i+n)/e,0]}isAccelerated(){const{group:t,state:e}=this;return t?.tracks.has(this)&&!t.isJS&&this.canAccelerate&&("running"===e||"paused"===e)}liveValue(){return this.isAccelerated()?this.sampleAt(U.now()):void 0}tween(){const{keyframes:t,type:e,repeat:n,delay:i=0}=this.options;let s=-1;if(n||e!==fe||null!==this.holdTime)return;for(let e=1;e<t.length;e++)if(t[e]!==t[e-1]){if(s>=0)return;s=e-1}let{ease:o}=this.options;L(o)&&(o=o[s]);const r=this.offsets(),a=t=>this.startTime+(i+r[t]*this.totalDuration)/this.speed;if(s>=0){const t=B(o)?An(o):(t=>Qn.has(t))(o)?Mn[o]:I(o);return[a(s),a(s+1),"string"==typeof t||ni(t(0),0)&&ni(t(1),1)?t:void 0]}}boundaries(t,e){const{startTime:n,speed:i,resolvedDuration:s,options:o}=this,{delay:r=0,repeat:a=0,repeatDelay:l=0,repeatType:c,type:u}=o,h=(u||fe)===fe?this.offsets():[0,1],d=n+r/i,p=[];if(null!==this.holdTime||!(s>0))return p;for(let n=Math.max(0,Math.floor((t-d)*i/s));n<=a;n++){const o=d+n*s/i;if(o>e)break;for(const r of h){const a=o+(n%2&&c&&"loop"!==c?1-r:r)*(s-l)/i;a>t&&a<e&&p.push(a)}}return p}numberAt(t){return parseFloat(this.sampleAt(t,!0))}sync(){const t=U.now(),e=this.sampleAt(t,!0);this.options.motionValue.setWithVelocity(null===this.holdTime?this.sampleAt(t-10,!0):e,e,10)}play(){this.isStopped||((this.group||function(t){const e=t.current,n=new Set,i=new Map;let s,o,r={},a=[],l=new Map,c=[],u=!1,d=!1,p=!1,m=!1,f=-1/0,g=1/0;const y=t=>{for(const e of n)if(e.name===t)return!0},v=(e,n)=>{const s={};for(const o of void 0===e?Qe:a){const a=i.get(o),l=void 0===e?li(t,o):a?a.sampleAt(n>e&&!a.timing()[1]?n:e):r[o];void 0!==l&&(s[o]=l)}return s},x=(t,e)=>{let n="";for(const i in t){const s=t[i];e&&qn(i,s)||(n+=Gn(i,s)+" ")}return(e?n.trim():n)||"none"},w=(t,e)=>x(v(t,e)),T=(t=v())=>{e.style.transform=x(t,!0)},b=t=>{t.onfinish=t.oncancel=null,t.cancel()},S=(t=!0)=>{clearTimeout(s),g=1/0,o=void 0,t&&T(),c.forEach(({animation:t})=>b(t)),c=[]},P=(t,n)=>new Animation(new KeyframeEffect(e,t,n)),A=(t,e,n=1/0)=>{const i={animation:t,offset:e,end:n};t.startTime=U.now()+e,n<1/0&&(t.onfinish=()=>{i.isDone=!0,c.some(t=>t.end===1/0)&&(b(t),c=c.filter(t=>t!==i)),O.schedule(!1)}),t.oncancel=()=>c.includes(i)&&O.demote(),c.push(i)},M=(t,e,n)=>{const i=(e,n)=>Math.abs(t(n)-t(e)),s=i(e,n);for(;n-e>.01;){const t=(e+n)/2;i(e,t)>i(t,n)?n=t:e=t}return i(e,n)>s/2?[e,n]:[]},E=(t,e,n,i)=>{const s=ei(e,n);if(4*i.length>s)return;let o;for(const i of t){const t=i.numberAt(e),s=(i.numberAt((e+n)/2)-t)/(i.numberAt(n)-t);if(s==s)if(void 0===o)o=s;else if(!ni(s,o))return}const r=si(e,n,s).concat(i).sort(ii),a=t=>h(e,n,t);let l,c;for(const n of t){const t=n.numberAt(e),i=r.map(e=>n.numberAt(e)-t),s=i[i.length-1],o=i.some(t=>Math.abs(t)*Zn>Math.abs(s))?0:s,a=i.map(t=>o?t/o:t);if(o&&!l)l=a,c=e=>(n.numberAt(e)-t)/o;else if(a.some((t,e)=>!ni(t,o&&l[e])))return}if(!l||l.every((t,e)=>ni(t,a(r[e]))))return"linear";const u=[],d=(t,e=c(t))=>u.push(Ae(e)+" "+Ae(100*a(t))+"%");return l.forEach((t,e)=>{e&&Math.abs(t-l[e-1])>.2&&M(c,r[e-1],r[e]).forEach(t=>d(t)),d(r[e],t)}),"linear("+u+")"},V=(t,e,n,i)=>{const s=[e],o=[];let r=n,a=e;for(const i of t){const t=i.tween();if("linear"!==t?.[2]){const[s,l]=i.timing(),[c,u]=t||[e,l?n:s];r=Math.min(r,c),a=Math.max(a,u),o.push(i)}}r=Math.max(e,r),a=Math.min(n,a);const l=(t,e)=>o.every(n=>!(Math.abs(n.numberAt((t+e)/2)-(n.numberAt(t)+n.numberAt(e))/2)>(n.name.startsWith("scale")?.001:.1))),c=(e,n,i)=>{if(n-e<1||l(e,n))s.push(n);else if(i<4)c(e,(e+n)/2,i+1),c((e+n)/2,n,i+1);else{for(const i of t)s.push(...M(t=>i.numberAt(t),e,n));s.push(n)}},u=a>r?si(r,a,Math.ceil((a-r)/100)):[];u.push(n);for(const t of i)u.push(t,Math.min(t+.01,n));let h=e;for(const t of u.sort(ii))t>h&&c(h,t,0),h=t;return s.sort(ii)},k=t=>{let e;for(const n of t){const t=n.tween();if(!t||e&&(Math.abs(t[0]-e[0])>1||Math.abs(t[1]-e[1])>1))return;e=[t[0],t[1],e&&t[2]!==e[2]?void 0:t[2]]}return e},D=(t,e,n,i,s={fill:"both"},o)=>{const r=i?[]:t.flatMap(t=>t.boundaries(e,n)),a=i||E(t,e,n,r),l=a?[e,n]:V(t,e,n,r),c=l.map(t=>w(t,o));let u={transform:c};return a||(u.offset=l.map(t=>h(e,n,t))),c.every(t=>t===c[0])&&(T(v(e,o)),u=null),P(u,{...s,duration:n-e,easing:a||"linear"})},C=t=>{const e=U.now()+t;e<g&&(clearTimeout(s),g=e,s=setTimeout(()=>{g=1/0,O.schedule(!1)},t))},R=e=>{let s=e,u=0,h=0;const d=[],p=[],m=new Set;i.clear(),l=new Map;for(const t of n){i.set(t.name,t);const[n,o]=t.timing(),r=n===1/0;if(l.set(t,[t.at(e),t.speed,r]),!r){if(t.speed<0)return;if(o){if(u){const t=(n-h)/o;if(Math.abs(o-u)>1||Math.abs(t-Math.round(t))*u>1)return}else u=o,h=n;p.push(t)}else m.add(n);d.push(t),s=Math.max(s,n)}}r={},a=Qe.filter(e=>{if(i.has(e))return!0;const n=r[e]=li(t,e);return void 0!==n&&!qn(e,n)}),S(!1);const f=!u&&k(d);try{if(s>e){let t;if(f&&f[1]>e){const[n,i,r]=f;if(n-e>Jn)return d.forEach(t=>t.sync()),C(o=n-e-Jn),!0;t="string"==typeof r?r:r?((t,e)=>{let n=ti.get(t);return n?.[0]!==e&&(n=[e,"linear("+de(Array(e+1)).map(e=>Ae(t(e))+" "+Ae(100*e)+"%")+")"],ti.set(t,n)),n[1]})(r,ei(n,i)):E(d,n,i,[]),t&&A(D(d,n,i,t,{fill:"both",endDelay:s-i}),n-e,s-n)}t||A(D(d,e,s),0,s-e),m.forEach(t=>t<s-1&&A(P(null,{duration:t-e}),0,t-e))}if(u){const t=h+Math.floor((s-h)/u)*u;A(D(p,t,t+u,void 0,{iterations:1/0,iterationStart:(s-t)/u,fill:"forwards"},s),s-e)}}catch{return}return c.length||S(),!0},L=(t,e)=>{let i,s=0;for(const e of n){const n=l.get(e);if(!n)return!1;const[o,r,a]=n,u=e.at(t),h=e.timing()[0]===1/0;if(a){if(h&&(u===o||!c.length))continue;return!1}const d=(u-o)/r,p=h?0:e.speed/r;if(void 0===i)i=d,s=p;else if(Math.abs(d-i)>1||p!==s)return!1}if(void 0===i)return!0;if(!c.length){if(void 0===o||e&&s)return!1;if(s){const t=(o-i)/s;if(t<1)return!1;C(t)}return!0}for(const{offset:t,end:n,isDone:s}of c){const o=i-t;if(n<1/0&&(s?o<n-1:o<0&&(e||t<=0)||o>=n))return!1}for(const{animation:e,offset:n,isDone:o}of c){if(o)continue;const r=i-n;s&&e.updatePlaybackRate&&"running"===e.playState&&Math.abs(Number(e.currentTime)-r)<20?e.playbackRate!==s&&e.updatePlaybackRate(s):s?(e.playbackRate!==s&&(e.playbackRate=s),e.startTime=t-r/s):(e.startTime=null,e.currentTime=r)}return!0},j=()=>!n.size&&(p=!0,ri(e)===O&&_n.delete(e),O.isJS||S(),!0),B=()=>{const e=U.now();if(O.isJS||(O.isFinishing=!0,n.forEach(n=>{const[i,s]=n.timing();"running"===n.state&&n.speed>0&&!s&&i<=e+1&&(n.complete(),r[n.name]=li(t,n.name),l.has(n)||(u=!0))}),O.isFinishing=!1),d=!1,p)return;if(n.forEach(t=>ai(t)&&n.delete(t)),j())return;for(const t of n)if(!t.canAccelerate)return O.demote(!0);O.isJS&&(O.isJS=!1,u=!0,n.forEach(t=>t.stopJS()));const i=u,s=m;if(u=m=!1,i||!L(e,s)){if(s){if(e-f<100)return O.demote();f=e}if(!R(e))return O.demote()}else if(void 0!==o&&!s)return;n.forEach(t=>t.timing()[0]===1/0&&t.sync())},O={tracks:n,isJS:!1,isFinishing:!1,schedule(t,e){p||(u||(u=t),m||(m=!!e),d||(d=!0,F.isProcessing?Kt.render(B,!1,!0):pi(B)))},release(t){ai(t)&&n.delete(t),j()||O.schedule(!0)},check(){if(!O.isJS)for(const e in r)if(li(t,e)!==r[e]&&!y(e))return O.schedule(!0,!0)},demote(t){if(!O.isJS&&!p)return n.forEach(e=>{e.isAccelerated()&&e.sync(),t||(e.canAccelerate=!1)}),O.isJS=!0,l=new Map,S(),n.forEach(t=>"running"===t.state&&t.js?.start()),!0}};return _n.set(e,O),O}(oi(this.options))).tracks.add(this),super.play())}pause(){super.pause(),this.isAccelerated()&&this.group.schedule(!1)}complete(){super.complete();const{group:t}=this;t&&!t.isJS&&this.tick(U.now())}get time(){return this.isAccelerated()?m(i(0,this.totalDuration,this.at(U.now())-(this.options.delay||0))):super.time}set time(t){(ui??(ui=Object.getOwnPropertyDescriptor(Me.prototype,"time").set)).call(this,t)}attachTimeline(t){return this.canAccelerate=!1,this.group?.demote(!0),super.attachTimeline(t)}}const pi=t=>{hi||queueMicrotask(()=>{const t=hi;hi=void 0,t.forEach(t=>t())}),(hi||(hi=[])).push(t)};class mi extends Se{constructor(t){super(),this.stop=()=>{this._animation&&(this._animation.stop(),this.stopTimeline?.()),this.keyframeResolver?.cancel()},this.createdAt=U.now();const{keyframes:e,name:n,motionValue:i,element:s}=t,o=t;o.autoplay??(o.autoplay=!0),o.delay??(o.delay=0),o.type??(o.type="keyframes"),o.repeat??(o.repeat=0),o.repeatDelay??(o.repeatDelay=0),o.repeatType??(o.repeatType="loop");const r=s?.KeyframeResolver||yn;this.keyframeResolver=new r(e,(t,e,n)=>this.onKeyframesResolved(t,e,o,!n),n,i,s),this.keyframeResolver?.scheduleResolve()}onKeyframesResolved(t,e,n,i){this.keyframeResolver=void 0;const{name:o,type:r,velocity:a,delay:l,isHandoff:c,onUpdate:u}=n;this.resolvedAt=U.now();const h=function(t,e,n,i){const s=t[0];if(null===s)return!1;if("display"===e||"visibility"===e)return!0;const o=t[t.length-1],r=Bn(s,e),a=Bn(o,e);return!(!r||!a)&&(function(t){const e=t[0];if(1===t.length)return!0;for(let n=0;n<t.length;n++)if(t[n]!==e)return!0}(t)||("spring"===n||kn(n))&&i)}(t,o,r,a);h||(!s.instantAnimations&&l||u?.(ye(t,n,e)),t[0]=t[t.length-1],On(n),n.repeat=0);const{onComplete:d}=n;n.finalKeyframe=e,n.keyframes=t,n.onComplete=()=>{d?.(),this.notifyFinished()};const p=h&&!c&&$n(n),m=!p&&(({name:t,motionValue:e})=>t&&Qe.includes(t)&&e?.owner?.current instanceof HTMLElement&&Un()&&Pn())(n);let f;if(i&&(p||m||this.resolvedAt!==this.createdAt)&&(n.startTime??(n.startTime=we(this.createdAt,this.resolvedAt))),p){n.element=n.motionValue?.owner?.current;try{f=new jn(n)}catch{f=new Me(n)}}else f=m?new di(n):new Me(n);this.pendingTimeline&&(this.stopTimeline=f.attachTimeline(this.pendingTimeline),this.pendingTimeline=void 0),this._animation=f}get finished(){return this._animation?this._animation.finished:super.finished}then(t,e){return this.finished.finally(t).then(()=>{})}liveValue(){return this._animation?.liveValue?.()}get animation(){return this._animation||(this.keyframeResolver?.resume(),gn()),this._animation}get duration(){return this.animation.duration}get iterationDuration(){return this.animation.iterationDuration}get time(){return this.animation.time}set time(t){this.animation.time=t}get speed(){return this.animation.speed}get state(){return this.animation.state}set speed(t){this.animation.speed=t}get startTime(){return this.animation.startTime}attachTimeline(t){return this._animation?this.stopTimeline=this.animation.attachTimeline(t):this.pendingTimeline=t,()=>this.stop()}play(){this.animation.play()}pause(){this.animation.pause()}complete(){this.animation.complete()}cancel(){this._animation?.cancel(),this.keyframeResolver?.cancel()}}class fi{constructor(t){this.stop=()=>{for(const t of this.animations)t.stop()},this.animations=t.filter(Boolean)}get finished(){return Promise.all(this.animations.map(t=>t.finished))}getAll(t){return this.animations[0][t]}attachTimeline(t){const e=this.animations.map(e=>e.attachTimeline(t));return()=>{e.forEach((t,e)=>{t&&t(),this.animations[e].stop()})}}get time(){return this.getAll("time")}set time(t){for(const e of this.animations)e.time=t}get speed(){return this.getAll("speed")}set speed(t){for(const e of this.animations)e.speed=t}get state(){return this.getAll("state")}get startTime(){return this.getAll("startTime")}get duration(){return gi(this.animations,"duration")}get iterationDuration(){return gi(this.animations,"iterationDuration")}play(){for(const t of this.animations)t.play()}pause(){for(const t of this.animations)t.pause()}cancel(){for(const t of this.animations)t.cancel()}complete(){for(const t of this.animations)t.complete()}}function gi(t,e){let n=0;for(let i=0;i<t.length;i++){const s=t[i][e];null!==s&&s>n&&(n=s)}return n}class yi extends fi{then(t,e){return this.finished.finally(t).then(()=>{})}}class vi extends Cn{constructor(t){super(),this.animation=t,t.onfinish=this.onFinish=()=>{t.onfinish=null,this.finishedTime=this.time,this.notifyFinished()},be(this,{})}}const xi=new WeakMap,wi=(t,e="")=>`${t}:${e}`;function Ti(t){let e=xi.get(t);return e||(e=new Map,xi.set(t,e)),e}function bi(t,e,n,i=0,s=1){const o=Array.from(t).sort((t,e)=>t.sortNodePosition(e)).indexOf(e),r=t.size,a=(r-1)*i;return"function"==typeof n?n(o,r):1===s?o*i:a-o*i}const Si={current:void 0};class Pi{constructor(t,e={}){this.canTrackVelocity=null,this.events={},this.updateAndNotify=t=>{const e=U.now();if(this.updatedAt!==e&&this.setPrevFrameValue(),this.prev=this.current,this.setCurrent(t),this.current!==this.prev&&(this.dirty(),this.dependents))for(const t of this.dependents)t.dirty()},this.hasAnimated=!1,this.setCurrent(t),this.owner=e.owner}setCurrent(t){var e;this.current=t,this.updatedAt=U.now(),null===this.canTrackVelocity&&void 0!==t&&(this.canTrackVelocity=(e=this.current,!isNaN(parseFloat(e))))}setPrevFrameValue(t=this.current){this.prevFrameValue=t,this.prevUpdatedAt=this.updatedAt}onChange(t){return this.on("change",t)}on(t,e){var n;return"change"===t?this.onChangeSubscribe(e):((n=this.events)[t]||(n[t]=new d)).add(e)}onChangeSubscribe(t){const{events:e}=this;return e.change||this.changeSubscriber?(e.change||(e.change=new d,e.change.add(this.changeSubscriber),this.changeSubscriber=void 0),e.change.add(t)):this.changeSubscriber=t,()=>{this.changeSubscriber===t?this.changeSubscriber=void 0:e.change?.remove(t),this.stopIfUnobserved()}}stopIfUnobserved(){Kt.read(()=>{this.changeSubscriber||this.events.change?.getSize()||this.stop()})}clearListeners(){this.changeSubscriber=void 0;for(const t in this.events)this.events[t].clear()}attach(t,e){this.passiveEffect=t,this.stopPassiveEffect=e}set(t){this.passiveEffect?this.passiveEffect(t,this.updateAndNotify):this.updateAndNotify(t)}setWithVelocity(t,e,n){this.set(e),this.prev=void 0,this.prevFrameValue=t,this.prevUpdatedAt=this.updatedAt-n}jump(t,e=!0){e&&(this.updatedAt=U.now(),this.stop()),this.updateAndNotify(t),this.prev=t,this.prevUpdatedAt=this.prevFrameValue=void 0,this.stopPassiveEffect?.()}dirty(){const{current:t,changeSubscriber:e}=this;e?e(t):this.events.change?.notify(t)}addDependent(t){(this.dependents||(this.dependents=new Set)).add(t)}removeDependent(t){this.dependents?.delete(t)}get(){Si.current?.push(this);const t=this.animation?.liveValue?.();return void 0===t?this.current:t}getCurrent(){return this.current}getPrevious(){return this.prev}getVelocity(){const t=U.now();if(!this.canTrackVelocity||void 0===this.prevFrameValue||t-this.updatedAt>30)return 0;const e=Math.min(this.updatedAt-this.prevUpdatedAt,30);return f(parseFloat(this.current)-parseFloat(this.prevFrameValue),e)}start(t){return new Promise(e=>this.run(t,e))}run(t,e){this.stop(),this.hasAnimated=!0;let n,i=!1;n=t(()=>{i=!0,this.events.animationComplete?.notify(),this.animation===n&&(this.animation=void 0),e?.()}),i||(this.animation=n),this.events.animationStart?.notify()}stop(){this.animation&&(this.animation.stop(),this.events.animationCancel?.notify()),this.animation=void 0}isAnimating(){return!!this.animation}destroy(){this.dependents?.clear(),this.events.destroy?.notify(),this.clearListeners(),this.stop(),this.stopPassiveEffect?.()}}function Ai(t,e){return new Pi(t,e)}function Mi(t,e){if(t?.inherit&&e){const{inherit:n,...i}=t;return{...e,...i}}return t}function Ei(t,e){const n=t?.[e]??t?.default??t;return n!==t?Mi(n,t):n}const Vi={type:"spring",stiffness:500,damping:25,restSpeed:10},ki={type:"keyframes",duration:.8},Di={type:"keyframes",ease:[.25,.1,.35,1],duration:.3},Ci=(t,{keyframes:e})=>e.length>2?ki:tn.has(t)?t.startsWith("scale")?{type:"spring",stiffness:550,damping:0===e[1]?2*Math.sqrt(550):30,restSpeed:10}:Vi:Di,Ri=new Set(["when","delay","delayChildren","staggerChildren","staggerDirection","repeat","repeatType","repeatDelay","from","elapsed","out","mixer"]);function Li(t){for(const e in t)if(!Ri.has(e))return!0;return!1}const ji=(t,e,n,i={},o,r)=>a=>{const l=Ei(i,t)||{},c=l.delay||i.delay||0;let{elapsed:u=0}=i;u-=p(c);const h={keyframes:Array.isArray(n)?n:[null,n],ease:"easeOut",velocity:e.getVelocity(),...l,delay:-u,onUpdate:t=>{e.set(t),l.onUpdate&&l.onUpdate(t)},onComplete:()=>{a(),l.onComplete&&l.onComplete()},name:t,motionValue:e,element:r?void 0:o,hasOnUpdate:!!l.onUpdate};Li(l)||Object.assign(h,Ci(t,h)),h.duration&&(h.duration=p(h.duration)),h.repeatDelay&&(h.repeatDelay=p(h.repeatDelay)),void 0!==h.from&&(h.keyframes[0]=h.from);let d=!1;if((!1===h.type||0===h.duration&&!h.repeatDelay)&&(On(h),0===h.delay&&(d=!0)),(s.instantAnimations||s.skipAnimations||o?.shouldSkipAnimations||l.skipAnimations)&&(d=!0,On(h),h.delay=0),h.allowFlatten=!l.type&&!l.ease,d&&!r&&void 0!==e.get()){const t=ye(h.keyframes,l);if(void 0!==t)return void Kt.update(()=>{h.onUpdate(t),h.onComplete()})}return l.isSync?new Me(h):new mi(h)};function Bi(t,e,n,i){const s=1-t;return s*s*e+2*s*t*n+t*t*i}function Oi(t,e,n,i,s,o,r){const a=2*(1-t)*(n-e)+2*t*(i-n),l=2*(1-t)*(o-s)+2*t*(r-o);return Math.atan2(l,a)*(180/Math.PI)}function Ii(t,e,n,i,s,o){const r=n-t,a=i-e,l=Math.sqrt(r*r+a*a);if(l>0){const n=s*l;return{x:t+r*o+-a/l*n,y:e+a*o+r/l*n}}return{x:t,y:e}}const Fi=/^var\(--(?:([\w-]+)|([\w-]+), ?([a-zA-Z\d ()%#.,-]+))\)/u;function Wi(t){const e=Fi.exec(t);if(!e)return[,];const[,n,i,s]=e;return[`--${n??i}`,s]}function Ni(t,e,n=1){const[i,s]=Wi(t);if(!i)return;const r=window.getComputedStyle(e).getPropertyValue(i);if(r){const t=r.trim();return o(t)?parseFloat(t):t}return X(s)?Ni(s,e,n+1):s}function Ui(t,e,n,i){const s=e=>"function"==typeof e?e(void 0!==n?n:t.custom,...function(t){const e=[{},{}];return t?.values.forEach((t,n)=>{e[0][n]=t.get(),e[1][n]=t.getVelocity()}),e}(i)):e;return"string"==typeof(e=s(e))&&(e=t.variants&&t.variants[e]),s(e)}function $i(t,e,n){return Ui(t.getProps(),e,n,t)}const zi=(t,e)=>"exit"===e?t.presenceContext?.custom:void 0,Ki=new Set(["width","height","top","left","right","bottom",...Qe]),Yi=t=>Array.isArray(t);function Xi(t,e,n){t.hasValue(e)?t.getValue(e).set(n):t.addValue(e,Ai(n))}function Gi(t){return Yi(t)?t[t.length-1]||0:t}function qi(t,e){const n=$i(t,e);let{transitionEnd:i={},transition:s={},...o}=n||{};o={...o,...i};for(const e in o){Xi(t,e,Gi(o[e]))}}const Hi=t=>Boolean(t&&t.getVelocity);function _i(t){return Boolean(Hi(t)&&t.add)}function Zi(t,e){const n=t.getValue("willChange");if(_i(n))return n.add(e);if(!n&&s.WillChange){const n=new s.WillChange("auto");t.addValue("willChange",n),n.add(e)}}const Ji="data-framer-appear-id";function Qi(t){return t.props[Ji]}const ts="undefined"!=typeof window;function es({protectedKeys:t,needsAnimating:e},n){const i=n in t&&!e[n];return e[n]=!1,i}function ns(t,e,{delay:n=0,transitionOverride:i,type:s}={}){let{transition:o,transitionEnd:r,...a}=e;const l=t.getDefaultTransition();o=o?Mi(o,l):l;const c=o?.reduceMotion,u=o?.skipAnimations;i&&(o=i);const h=[],d=s&&t.animationState?.getState()[s],p=o?.path;p&&(p.animateValues?p.animateValues(e=>t.getValue(e,t.latestValues[e]??0),a,o,n,h):p.animateVisualElement?.(t,a,o,n,h));for(const e in a){const i=t.getValue(e,t.latestValues[e]??null),s=a[e];if(void 0===s||d&&es(d,e))continue;const r={delay:n,...Ei(d?.out[e]||o||{},e)};u&&(r.skipAnimations=!0);const l=i.get();if(void 0!==l&&!i.isAnimating()&&!Array.isArray(s)&&s===l&&!r.velocity){Kt.update(()=>i.set(s));continue}let p=!1;if(ts&&window.MotionHandoffAnimation){const n=Qi(t);if(n){const t=window.MotionHandoffAnimation(n,e,Kt);null!==t&&(r.startTime=t,p=!0)}}Zi(t,e);const m=c??t.shouldReduceMotion;i.run(ji(e,i,s,m&&Ki.has(e)?{type:!1}:r,t,p));const f=i.animation;f&&h.push(f)}if(r){const e=()=>Kt.update(()=>{r&&qi(t,r)});h.length?Promise.all(h).then(e):e()}return h}function is(t,e,n={}){const i=$i(t,e,zi(t,n.type)),s=n.transitionOverride||(i?.transition??(t.getDefaultTransition()||{})),o=()=>Promise.all(i?ns(t,i,n):[]),r=(i=0)=>{const{variantChildren:o}=t,{delayChildren:r=0,staggerChildren:a,staggerDirection:l}=s,c=[];return o?.forEach(t=>{t.notify("AnimationStart",e),c.push(is(t,e,{...n,delay:i+("function"==typeof r?0:r)+bi(o,t,r,a,l)}).then(()=>t.notify("AnimationComplete",e)))}),Promise.all(c)},{when:a}=s;return a?"beforeChildren"===a?o().then(()=>r()):r().then(o):Promise.all([o(),r(n.delay)])}function ss(t,e,n={}){t.notify("AnimationStart",e);return(Array.isArray(e)?Promise.all(e.map(e=>is(t,e,n))):"string"==typeof e?is(t,e,n):Promise.all(ns(t,$i(t,e,n.custom),n))).then(()=>{t.notify("AnimationComplete",e)})}const os=t=>e=>e.test(t),rs=[H,ct,lt,at,ht,ut,{test:t=>"auto"===t,parse:t=>t}],as=t=>rs.find(os(t));function ls(t){return"number"==typeof t?0===t:null===t||("none"===t||"0"===t||a(t))}const cs=new Set(["auto","none","0"]);class us extends yn{constructor(t,e,n,i,s){super(t,e,n,i,s,!0)}scheduleResolve(){if(this.canReadNow()&&(this.readKeyframes(),!this.needsMeasurement))return this.complete();super.scheduleResolve()}canReadNow(){const{unresolvedKeyframes:t,element:e,motionValue:n}=this,i=t[0]??n?.get();if(!e?.current||void 0===i)return!1;for(let e=0;e<t.length;e++)if(q(e?t[e]:i))return!1;return!0}readKeyframes(){const{unresolvedKeyframes:t,element:e,name:n}=this;if(!e?.current)return;super.readKeyframes();for(let n=0;n<t.length;n++){let i=t[n];if("string"==typeof i&&(i=i.trim(),X(i))){const s=Ni(i,e.current);void 0!==s&&(t[n]=s),n===t.length-1&&(this.finalKeyframe=i)}}if(this.resolveNoneKeyframes(),!Ki.has(n)||2!==t.length)return;const[i,s]=t;if("number"==typeof i&&"number"==typeof s)return;const o=as(i),r=as(s);if(q(i)!==q(s)&&cn[n])this.needsMeasurement=!0;else if(o!==r)if(en(o)&&en(r))for(let e=0;e<t.length;e++){const n=t[e];"string"==typeof n&&(t[e]=parseFloat(n))}else cn[n]&&(this.needsMeasurement=!0)}resolveNoneKeyframes(){const{unresolvedKeyframes:t,name:e}=this,n=[];for(let e=0;e<t.length;e++)(null===t[e]||ls(t[e]))&&n.push(e);n.length&&function(t,e,n){let i,s=0;for(;s<t.length&&!i;){const e=t[s];"string"==typeof e&&!cs.has(e)&&wt(e)&&(i=t[s]),s++}if(i&&n)for(const s of e)t[s]!==i&&(t[s]=Ue(n,i))}(t,n,e)}measure(){const{element:t,name:e}=this;return cn[e](window.getComputedStyle(t.current),()=>t.measureViewportBox())}measureInitialState(){const{element:t,unresolvedKeyframes:e,name:n}=this;if(!t?.current)return;"height"===n&&(this.suspendedScrollY=window.pageYOffset),this.measuredOrigin=this.measure(),e[0]=this.measuredOrigin;const i=e[e.length-1];void 0!==i&&this.motionValue?.jump(i,!1)}measureEndState(){const{element:t,unresolvedKeyframes:e}=this;if(!t?.current)return;this.motionValue?.jump(this.measuredOrigin,!1);const n=e.length-1,i=e[n];e[n]=this.measure(),null!==i&&void 0===this.finalKeyframe&&(this.finalKeyframe=i),this.resolveNoneKeyframes()}}const hs=["borderTopLeftRadius","borderTopRightRadius","borderBottomRightRadius","borderBottomLeftRadius"],ds=new Set(["borderWidth","borderTopWidth","borderRightWidth","borderBottomWidth","borderLeftWidth","borderRadius",...hs,"width","maxWidth","height","maxHeight","top","right","bottom","left","inset","insetBlock","insetBlockStart","insetBlockEnd","insetInline","insetInlineStart","insetInlineEnd","padding","paddingTop","paddingRight","paddingBottom","paddingLeft","paddingBlock","paddingBlockStart","paddingBlockEnd","paddingInline","paddingInlineStart","paddingInlineEnd","margin","marginTop","marginRight","marginBottom","marginLeft","marginBlock","marginBlockStart","marginBlockEnd","marginInline","marginInlineStart","marginInlineEnd","fontSize","backgroundPositionX","backgroundPositionY"]);function ps(t,e){for(let n=0;n<t.length;n++)"number"==typeof t[n]&&ds.has(e)&&(t[n]=t[n]+"px")}const ms=l(()=>{try{document.createElement("div").animate({opacity:[1]})}catch(t){return!1}return!0}),fs=[];function gs(t){ys(t),fs.unshift(t)}function ys(t){n(fs,t)}function vs(t){return fs.find(e=>e.test(t))}function xs(t,e,n={},i){const s=[],{velocity:o,path:r}=n,a=n.reduceMotion??i?.shouldReduceMotion;r?.animateValues&&i&&(e={...e},r.animateValues(t,e,n,0,s));for(const r in e){if("transition"===r||"transitionEnd"===r)continue;const l=e[r];if(void 0===l)continue;const c=t(r),u=c.get();void 0===u||c.isAnimating()||Array.isArray(l)||l!==u||o?(c.run(ji(r,c,l,a&&Ki.has(r)?{type:!1}:n,i)),c.animation&&s.push(c.animation)):Kt.update(()=>c.set(l))}const{transitionEnd:l}=e;if(l){const e=()=>Kt.update(()=>{for(const e in l)t(e).set(l[e])});s.length?Promise.all(s).then(e):e()}return s}function ws(t,e,n,i,s){let o,r=!1;const a=xs(i=>{let a=o?.[i]??t.get(e,i);if(!a){let l;if(!s){const s=n[i];l=function(t){const e=Array.isArray(t)?t[0]:void 0;return null===e?void 0:e}(s)??t.read(e,i,s)}a=Ai(l,{owner:s}),r?t(e,{[i]:a}):(o||(o={}))[i]=a}return a},n,i,s);return r=!0,o&&t(e,o),a}function Ts(t){return r(t)&&"offsetHeight"in t&&!("ownerSVGElement"in t)}function bs(t){return r(t)&&"ownerSVGElement"in t}const Ss={};function Ps(t){return Ss.current?.add(t),t}function As(t){const e=Ss.current;if(!e)return;let n,i=!1;const s=e.add(()=>{i=!0,n?.()});t.then(t=>{t&&(n=()=>t.stop(),i?n():t.finished.then(s))},s)}const Ms=t=>Ss.current?Ss.current.bind(t):t;function Es(t,e,n){if(null==t)return[];if(t instanceof EventTarget)return[t];if("string"==typeof t){const i=e?e.current:Ss.current?.root||document,s=n?.[t]??i.querySelectorAll(t);return s?Array.from(s):[]}return Array.from(t).filter(t=>null!=t)}function Vs(t){const{test:e,read:n,get:i,flush:s,state:o}=t;return Object.assign((e,n)=>{const i=Es(e),s=[];for(const e of i){const i=t(e,n);s.push(i)}return()=>{for(const t of s)t()}},{test:e,read:n,get:i,flush:s,state:o})}class ks{constructor(t=Kt.render){this.step=t,this.values=new Map,this.pending=[],this.numPending=0,this.flush=()=>{const{pending:t,numPending:e}=this;this.numPending=0;for(let n=0;n<e;n++)t[n]()}}set(t,e,n,i){if(this.values.get(t)?.onRemove(),i)for(const t of this.values.values())t.value===i&&(n=t.render);const s=()=>n&&this.schedule(n);void 0!==e.get()&&s();const o=e.on("change",s),r=()=>{o(),n&&!i&&this.cancel(n),this.values.get(t)?.onRemove===r&&this.values.delete(t)};return this.values.set(t,{value:e,render:i?void 0:n,onRemove:r}),r}get(t){return this.values.get(t)?.value}release(){const t=new Map;return this.values.forEach((e,n)=>{t.set(n,e.value),e.onRemove()}),this.transformKeys=this.transformValues=void 0,t}schedule(t){const{pending:e,numPending:n}=this;for(let i=0;i<n;i++)if(e[i]===t)return;n||this.step(this.flush),e[this.numPending++]=t}cancel(t){const{pending:e}=this;for(let n=0;n<this.numPending;n++)if(e[n]===t)return void(e[n]=e[--this.numPending])}}function Ds(t,{step:e,...n}={}){const i=new WeakMap;return Object.assign((n,s)=>{const o=i.get(n)??new ks(e);i.set(n,o);const r=[];for(const e in s){const i=s[e],a=t(n,o,e,i);r.push(a)}return()=>{for(const t of r)t()}},n,{get:(t,e)=>i.get(t)?.get(e),flush:t=>i.get(t)?.flush(),state:t=>i.get(t)})}const Cs=new Set(["originX","originY","originZ"]),Rs=(t,e)=>zn(t.get(e)?.get(),je[e]),Ls=(t,e,n,i)=>{let s,o;if(tn.has(n)){if("pathRotation"!==n){const t=e.transformKeys??(e.transformKeys=[]);(e.transformValues??(e.transformValues={}))[n]=i,t.includes(n)||(t.push(n),t.sort((t,e)=>Qe.indexOf(t)-Qe.indexOf(e)))}e.get("transform")||(Ts(t)||e.get("transformBox")||Ls(t,e,"transformBox",new Pi("fill-box")),e.set("transform",new Pi("none"),()=>{_n.get(t)?.check(),t.style.transform=function(t){let e="";const{transformKeys:n=[],transformValues:i={}}=t;for(let t=0;t<n.length;t++){const s=n[t],o=i[s].getCurrent();void 0!==o&&(qn(s,o)||(e+=(e&&" ")+Gn(s,o)))}const s=t.get("pathRotation")?.get();return s&&(e+=(e&&" ")+Gn("rotate",s)),e||"none"}(e)})),o=e.get("transform")}else Cs.has(n)?(e.get("transformOrigin")||e.set("transformOrigin",new Pi(""),()=>{const n=Rs(e,"originX")??"50%",i=Rs(e,"originY")??"50%",s=Rs(e,"originZ")??0;t.style.transformOrigin=`${n} ${i} ${s}`}),o=e.get("transformOrigin")):s=vn(n)?()=>{t.style.setProperty(n,i.getCurrent())}:()=>{t.style[n]=zn(i.getCurrent(),je[n])};return e.set(n,i,s,o)},js=(t,e)=>{if(tn.has(e))return Je(t,e);const n=getComputedStyle(t),i=vn(e)?n.getPropertyValue(e):n[e];return"string"==typeof i&&i.trim()||0},Bs=Ds(Ls,{test:t=>Ts(t)||bs(t),read:js}),Os=Vs(Bs);function Is(t){return t.replace(/([A-Z])/g,t=>`-${t.toLowerCase()}`)}function Fs(t,e,n){const{style:i,vars:s,transformOrigin:o}=t;let r=!1,a=!1;for(const t in e){const n=e[t];if(tn.has(t))r=!0;else if(K(t))s[t]=n;else{const e=zn(n,je[t]);t.startsWith("origin")?(a=!0,o[t]=e):i[t]=e}}if(e.transform||(r||n?i.transform=Hn(e,t.transform,n):i.transform&&(i.transform="none")),a){const{originX:t="50%",originY:e="50%",originZ:n=0}=o;i.transformOrigin=`${t} ${e} ${n}`}}const Ws={offset:"stroke-dashoffset",array:"stroke-dasharray"},Ns={offset:"strokeDashoffset",array:"strokeDasharray"};function Us(t,e,n=1,i=0,s=!0){t.pathLength=1;const o=s?Ws:Ns;t[o.offset]=""+-i,t[o.array]=`${e} ${n}`}const $s=["transform","opacity","clipPath","filter","offsetDistance","offsetPath","offsetRotate","offsetAnchor"];function zs(t,{attrX:e,attrY:n,attrScale:i,pathLength:s,pathSpacing:o=1,pathOffset:r=0,...a},l,c,u){if(Fs(t,a,c),l)return void(t.style.viewBox&&(t.attrs.viewBox=t.style.viewBox));t.attrs=t.style,t.style={};const{attrs:h,style:d}=t;for(const t of $s)void 0!==h[t]&&(d[t]=h[t],delete h[t]);(d.transform||h.transformOrigin)&&(d.transformOrigin=h.transformOrigin??"50% 50%",delete h.transformOrigin),d.transform&&(d.transformBox=u?.transformBox??"fill-box",delete h.transformBox),void 0!==e&&(h.x=e),void 0!==n&&(h.y=n),void 0!==i&&(h.scale=i),void 0!==s&&Us(h,s,o,r,!1)}const Ks=(t,e,n,i,s=n)=>{const o=function(t,e){if(!(e in t))return!1;const n=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t),e)||Object.getOwnPropertyDescriptor(t,e);return n&&"function"==typeof n.set}(t,s);o||!s.startsWith("data")&&!s.startsWith("aria")||(s=Is(s));const r=je[n]||je[s],a=o?()=>{t[s]=zn(i.get(),je[n])}:()=>{const e=zn(i.get(),r);null==e?t.removeAttribute(s):t.setAttribute(s,String(e))};return e.set(n,i,a)},Ys=Vs(Ds(Ks));const Xs=(t,e,n,i)=>{if(n.startsWith("path")&&!tn.has(n))return function(t,e,n,i){return Kt.render(()=>t.setAttribute("pathLength","1")),"pathOffset"===n?e.set(n,i,()=>{const e=i.get();t.setAttribute("stroke-dashoffset",""+-e)}):(e.get("stroke-dasharray")||e.set("stroke-dasharray",new Pi("1 1"),()=>{const n=e.get("pathLength")?.get()??1,i=e.get("pathSpacing")?.get();t.setAttribute("stroke-dasharray",`${n} ${i??1-Number(n)}`)}),e.set(n,i,void 0,e.get("stroke-dasharray")))}(t,e,n,i);if(n.startsWith("attr"))return Ks(t,e,n,i,_s(n));if("d"===n)return e.set(n,i,()=>{const e=i.get()?.replace(/path\(|["')]/g,"");void 0===e?t.removeAttribute(n):t.setAttribute(n,e)});return(tn.has(n)||Cs.has(n)||vn(n)||n in t.style?Ls:Ks)(t,e,n,i)},Gs=(t,e)=>tn.has(e)?je[e]?.default||0:vn(e)||$s.includes(e)?js(t,e)||t.getAttribute(Is(e))||0:(e=_s(e),t.getAttribute(Is(e))??t.getAttribute(e)??void 0),qs=Ds(Xs,{test:bs,read:Gs}),Hs=Vs(qs);function _s(t){return t.replace(/^attr([A-Z])/,(t,e)=>e.toLowerCase())}function Zs({top:t,left:e,right:n,bottom:i}){return{x:{min:e,max:n},y:{min:t,max:i}}}function Js({x:t,y:e}){return{top:e.min,right:t.max,bottom:e.max,left:t.min}}function Qs(t,e){if(!e)return t;const n=e({x:t.left,y:t.top}),i=e({x:t.right,y:t.bottom});return{top:n.y,left:n.x,bottom:i.y,right:i.x}}function to(t){return void 0===t||1===t}function eo({scale:t,scaleX:e,scaleY:n}){return!to(t)||!to(e)||!to(n)}const no=["rotate","rotateX","rotateY","rotateZ","skewX","skewY"];function io(t){return eo(t)||oo(t)||so(t)}function so(t){return t.z||t.rotate||t.rotateX||t.rotateY||t.rotateZ||t.skewX||t.skewY}function oo(t){return ro(t.x)||ro(t.y)}function ro(t){return t&&"0%"!==t}function ao(t,e,n){return n+e*(t-n)}function lo(t,e,n,i,s){return void 0!==s&&(t=ao(t,s,i)),ao(t,n,i)+e}function co(t,e=0,n=1,i,s){t.min=lo(t.min,e,n,i,s),t.max=lo(t.max,e,n,i,s)}function uo(t,{x:e,y:n}){co(t.x,e.translate,e.scale,e.originPoint),co(t.y,n.translate,n.scale,n.originPoint)}const ho=.999999999999,po=1.0000000000001;function mo(t,e,n,i=!1){const s=n.length;if(!s)return;let o,r;e.x=e.y=1;for(let a=0;a<s;a++)o=n[a],r=o.projectionDelta,"contents"!==o.options.visualElement?.props.style?.display&&(!0===i&&o.options.layoutScroll&&o.scroll&&o!==o.root&&(fo(t.x,-o.scroll.offset.x),fo(t.y,-o.scroll.offset.y)),r&&(e.x*=r.x.scale,e.y*=r.y.scale,uo(t,r)),i&&(i.path?.[a]||i)!==o&&io(o.latestValues)&&vo(t,o.latestValues,o.layout?.layoutBox));e.x<po&&e.x>ho&&(e.x=1),e.y<po&&e.y>ho&&(e.y=1)}function fo(t,e){t.min+=e,t.max+=e}function go(t,e,n,i,s=.5){co(t,e,n,Vt(t.min,t.max,s),i)}function yo(t,e){return"string"==typeof t?parseFloat(t)/100*(e.max-e.min):t}function vo(t,e,n){const i=n??t;go(t.x,yo(e.x,i.x),e.scaleX,e.scale,e.originX),go(t.y,yo(e.y,i.y),e.scaleY,e.scale,e.originY)}function xo(t,e){return Zs(Qs(t.getBoundingClientRect(),e))}function wo(t,e,n){const i=xo(t,n),{scroll:s}=e;return s&&(fo(i.x,s.offset.x),fo(i.y,s.offset.y)),i}const To=()=>({x:document.documentElement.scrollLeft||document.body?.scrollLeft||0,y:document.documentElement.scrollTop||document.body?.scrollTop||0}),bo={},So=t=>bs(t)?qs:Bs;class Po{constructor(t,e){this.effect=t,this.current=e,this.KeyframeResolver=us}getValue(t){return this.effect.get(this.current,t)}readValue(t,e){return this.effect.read(this.current,t,e)}render(){this.effect.flush(this.current)}measureViewportBox(){return xo(this.current)}getProps(){return bo}}function Ao(t,e,n,i){if(Ss.current?.track(t),i)return xs(t=>i.getValue(t,null),e,n,i);const s=So(t);return ws(s,t,e,n,new Po(s,t))}const Mo=t=>So(t).state(t)?.release();function Eo(t,e){const n=So(t).state(t);if(!n)return;const i=_n.get(t);i&&(i.demote(),_n.delete(t));const{transformKeys:s}=n;n.release().forEach((t,n)=>{"transformBox"===n||"transform"===n&&s?.length||(t.owner=e,e.addValue(n,t))})}const Vo=Ds((t,e,n,i)=>e.set(n,i,()=>{t[n]=i.get()}),{test:t=>r(t),read:(t,e)=>{const n=t[e];return"string"==typeof n||"number"==typeof n?n:void 0}}),{schedule:ko,cancel:Do}=zt(queueMicrotask,!1);function Co(t,e,n){const i=Hi(t)?t:Ai(t);return i.run(ji("",i,e,n)),i.animation}const Ro={};const Lo={value:null,addProjectionMetrics:null,countProjection:void 0};function jo(t,e){const n=U.now();t=Ms(t);const i=({timestamp:s})=>{const o=s-n;o>=e&&(Yt(i),t(o-e))};return Kt.setup(i,!0),Ps(()=>Yt(i))}function Bo(t,e){return jo(t,p(e))}function Oo(t){return bs(t)&&"svg"===t.tagName}function Io(t){return Hi(t)?t.get():t}const Fo=t=>"number"==typeof t?t:parseFloat(t),Wo=hs.length,No=t=>"number"==typeof t||ct.test(t);function Uo(t,e,n,i,s,o){s?(t.opacity=Vt(0,n.opacity??1,zo(i)),t.opacityExit=Vt(e.opacity??1,0,Ko(i))):o&&(t.opacity=Vt(e.opacity??1,n.opacity??1,i));for(let s=0;s<Wo;s++){const o=hs[s];let r=$o(e,o),a=$o(n,o);if(void 0===r&&void 0===a)continue;r||(r=0),a||(a=0);0===r||0===a||No(r)===No(a)?(t[o]=Math.max(Vt(Fo(r),Fo(a),i),0),(lt.test(a)||lt.test(r))&&(t[o]+="%")):t[o]=a}for(let s=0;s<no.length;s++){const o=no[s];(e[o]||n[o])&&(t[o]=Vt(e[o]||0,n[o]||0,i))}}function $o(t,e){return void 0!==t[e]?t[e]:t.borderRadius}const zo=Yo(0,.5,V),Ko=Yo(.5,.95,c);function Yo(t,e,n){return i=>i<t?0:i>e?1:n(h(t,e,i))}function Xo(t,e){t.min=e.min,t.max=e.max}function Go(t,e){Xo(t.x,e.x),Xo(t.y,e.y)}function qo(t,e){t.translate=e.translate,t.scale=e.scale,t.originPoint=e.originPoint,t.origin=e.origin}function Ho(t){return t.max-t.min}function _o(t,e,n){return Math.abs(t-e)<=n}function Zo(t,e,n,i=.5){t.origin=i,t.originPoint=Vt(e.min,e.max,t.origin),t.scale=Ho(n)/Ho(e),t.translate=Vt(n.min,n.max,t.origin)-t.originPoint,(t.scale>=.9999&&t.scale<=1.0001||isNaN(t.scale))&&(t.scale=1),(t.translate>=-.01&&t.translate<=.01||isNaN(t.translate))&&(t.translate=0)}function Jo(t,e,n,i){Zo(t.x,e.x,n.x,i?.originX),Zo(t.y,e.y,n.y,i?.originY)}function Qo(t,e,n,i=0){const s=i?Vt(n.min,n.max,i):n.min;t.min=s+e.min,t.max=t.min+Ho(e)}function tr(t,e,n,i){Qo(t.x,e.x,n.x,i?.x),Qo(t.y,e.y,n.y,i?.y)}function er(t,e,n,i=0){const s=i?Vt(n.min,n.max,i):n.min;t.min=e.min-s,t.max=t.min+Ho(e)}function nr(t,e,n,i){er(t.x,e.x,n.x,i?.x),er(t.y,e.y,n.y,i?.y)}function ir(t,e,n,i,s){return t=ao(t-=e,1/n,i),void 0!==s&&(t=ao(t,1/s,i)),t}function sr(t,e=0,n=1,i=.5,s,o=t,r=t){if(lt.test(e)){e=parseFloat(e);e=Vt(r.min,r.max,e/100)-r.min}if("number"!=typeof e)return;let a=Vt(o.min,o.max,i);t===o&&(a-=e),t.min=ir(t.min,e,n,a,s),t.max=ir(t.max,e,n,a,s)}function or(t,e,[n,i,s],o,r){sr(t,e[n],e[i],e[s],e.scale,o,r)}const rr=["x","scaleX","originX"],ar=["y","scaleY","originY"];function lr(t,e,n,i){or(t.x,e,rr,n?.x,i?.x),or(t.y,e,ar,n?.y,i?.y)}const cr=t=>"undefined"!=typeof navigator&&navigator.userAgent&&navigator.userAgent.toLowerCase().includes(t),ur=cr("applewebkit/")&&!cr("chrome/")?Math.round:c;function hr(t){t.min=ur(t.min),t.max=ur(t.max)}function dr(t){hr(t.x),hr(t.y)}const pr=()=>({translate:0,scale:1,origin:0,originPoint:0}),mr=()=>({x:{translate:0,scale:1,origin:0,originPoint:0},y:{translate:0,scale:1,origin:0,originPoint:0}}),fr=()=>({min:0,max:0}),gr=()=>({x:{min:0,max:0},y:{min:0,max:0}});function yr(t){return 0===t.translate&&1===t.scale}function vr(t){return yr(t.x)&&yr(t.y)}function xr(t,e){return t.min===e.min&&t.max===e.max}function wr(t,e){return xr(t.x,e.x)&&xr(t.y,e.y)}function Tr(t,e){return Math.round(t.min)===Math.round(e.min)&&Math.round(t.max)===Math.round(e.max)}function br(t,e){return Tr(t.x,e.x)&&Tr(t.y,e.y)}function Sr(t){return Ho(t.x)/Ho(t.y)}function Pr(t,e){return t.translate===e.translate&&t.scale===e.scale&&t.originPoint===e.originPoint}class Ar{constructor(){this.members=[]}add(t){e(this.members,t);for(let e=this.members.length-1;e>=0;e--){const i=this.members[e];if(i===t||i===this.lead||i===this.prevLead)continue;const s=i.instance;s&&!1!==s.isConnected||i.snapshot||(n(this.members,i),i.unmount())}t.scheduleRender()}remove(t){if(n(this.members,t),t===this.prevLead&&(this.prevLead=void 0),t===this.lead){const t=this.members[this.members.length-1];t&&this.promote(t)}}relegate(t){for(let e=this.members.indexOf(t)-1;e>=0;e--){const t=this.members[e];if(!1!==t.isPresent&&!1!==t.instance?.isConnected)return this.promote(t),!0}return!1}promote(t,e){const n=this.lead;if(t!==n&&(this.prevLead=n,this.lead=t,t.show(),n)){n.updateSnapshot(),t.scheduleRender();const{layoutDependency:i}=n.options,{layoutDependency:s}=t.options;void 0!==i&&i===s||(t.resumeFrom=n,e&&(n.preserveOpacity=!0),n.snapshot&&(t.snapshot=n.snapshot,t.snapshot.latestValues=n.animationValues||n.latestValues),t.root?.isUpdating&&(t.isLayoutDirty=!0)),!1===t.options.crossfade&&n.hide()}}exitAnimationComplete(){this.members.forEach(t=>{t.options.onExitComplete?.(),t.resumingFrom?.options.onExitComplete?.()})}scheduleRender(){this.members.forEach(t=>t.instance&&t.scheduleRender(!1))}removeLeadSnapshot(){this.lead?.snapshot&&(this.lead.snapshot=void 0)}}function Mr(t,e){return e.max===e.min?0:t/(e.max-e.min)*100}const Er={correct:(t,e)=>{if(!e.target)return t;if("string"==typeof t){if(!ct.test(t))return t;t=parseFloat(t)}return`${Mr(t,e.target.x)}% ${Mr(t,e.target.y)}%`}},Vr={correct:(t,{treeScale:e,projectionDelta:n})=>{const i=t,s=Pt.parse(t);if(s.length>5)return i;const o=Pt.createTransformer(t),r="number"!=typeof s[0]?1:0,a=n.x.scale*e.x,l=n.y.scale*e.y;s[0+r]/=a,s[1+r]/=l;const c=Vt(a,l,.5);return"number"==typeof s[2+r]&&(s[2+r]/=c),"number"==typeof s[3+r]&&(s[3+r]/=c),o(s)}},kr={borderRadius:Object.assign({},Er,{applyTo:hs.slice()}),borderTopLeftRadius:Er,borderTopRightRadius:Er,borderBottomLeftRadius:Er,borderBottomRightRadius:Er,boxShadow:Vr};function Dr(t,e,n){let i="";const s=t.x.translate/e.x,o=t.y.translate/e.y,r=n?.z||0;(s||o||r)&&(i=`translate3d(${s}px, ${o}px, ${r}px) `);let a="";if(n){const{transformPerspective:t}=n;t&&(i=`perspective(${t}px) ${i}`);for(let t=0;t<no.length;t++){const e=no[t],i=n[e];i&&(a+=`${e}(${i}deg) `),!t&&n.pathRotation&&(a+=`rotate(${n.pathRotation}deg) `)}}if(a){1===e.x&&1===e.y||(i+=`scale(${1/e.x}, ${1/e.y}) `),i+=a;const n=t.x.scale*e.x,s=t.y.scale*e.y;1===n&&1===s||(i+=`scale(${n}, ${s})`)}else 1!==t.x.scale||1!==t.y.scale?i+=`scale(${t.x.scale}, ${t.y.scale})`:i||1===e.x&&1===e.y||(i="scale(1, 1)");return i||"none"}function Cr(t){return[t("x"),t("y")]}const Rr=(t,e)=>t.depth-e.depth;class Lr{constructor(){this.children=[],this.isDirty=!1}add(t){e(this.children,t),this.isDirty=!0}remove(t){n(this.children,t),this.isDirty=!0}forEach(t){this.isDirty&&this.children.sort(Rr),this.isDirty=!1,this.children.forEach(t)}}const jr={hasAnimatedSinceResize:!0,hasEverUpdated:!1},Br=["z","skew","skewZ"];let Or=0;function Ir(t,e,n,i){const{latestValues:s}=e;s[t]&&(n[t]=s[t],e.setStaticValue(t,0),i&&(i[t]=0))}const Fr=t=>t.instance&&_n.get(t.instance)?.demote()&&t.resetSkewAndRotation();function Wr(t){if(t.hasCheckedOptimisedAppear=!0,t.root===t)return;const{visualElement:e}=t.options;if(!e)return;const n=Qi(e);if(window.MotionHasOptimisedAnimation(n,"transform")){const{layout:e,layoutId:i}=t.options;window.MotionCancelOptimisedAnimation(n,"transform",Kt,!(e||i))}const{parent:i}=t;i&&!i.hasCheckedOptimisedAppear&&Wr(i)}function Nr(t){if(t)return!1!==t.options.allowProjection?t.projection:Nr(t.parent)}function Ur({attachResizeListener:t,defaultParent:e,measureScroll:n,checkIsScrollRoot:s,resetTransform:o}){return Object.assign(Ro,{...kr,...Ro}),class{static create(t,e,n){const{layoutId:i,layout:s,drag:o,dragConstraints:r,layoutScroll:a,layoutRoot:l,layoutAnchor:c,layoutCrossfade:u}=e,h=t.projection=new this(t.latestValues,e["data-framer-portal-id"]?void 0:Nr(t.parent));var d;h.setOptions({layoutId:i,layout:s,alwaysMeasureLayout:Boolean(o)||r&&(d=r,d&&"object"==typeof d&&Object.prototype.hasOwnProperty.call(d,"current")),visualElement:t,animationType:"string"==typeof s?s:"both",initialPromotionConfig:n,crossfade:u,layoutScroll:a,layoutRoot:l,layoutAnchor:c});const p=h.getStack()?.lead;p&&!h.root.isUpdateBlocked()&&(p.willUpdate(),p.scheduleCheckAfterUnmount())}constructor(t={},n=e?.()){this.id=Or++,this.animationId=0,this.animationCommitId=0,this.children=new Set,this.options={},this.isTreeAnimating=!1,this.isAnimationBlocked=!1,this.isLayoutDirty=!1,this.isProjectionDirty=!1,this.isSharedProjectionDirty=!1,this.isTransformDirty=!1,this.updateManuallyBlocked=!1,this.updateBlockedByResize=!1,this.isUpdating=!1,this.isSVG=!1,this.needsReset=!1,this.shouldResetTransform=!1,this.hasCheckedOptimisedAppear=!1,this.treeScale={x:1,y:1},this.eventHandlers=new Map,this.hasTreeAnimated=!1,this.updateScheduled=!1,this.scheduleUpdate=()=>this.update(),this.projectionUpdateScheduled=!1,this.checkUpdateFailed=()=>{this.isUpdating&&(this.isUpdating=!1,this.clearAllSnapshots())},this.updateProjection=()=>{this.projectionUpdateScheduled=!1,this.nodes.forEach(Kr),this.nodes.forEach(ta),this.nodes.forEach(ea),this.nodes.forEach(Yr),Lo.countProjection?.()},this.resolvedRelativeTargetAt=0,this.hasProjected=!1,this.isVisible=!0,this.animationProgress=0,this.sharedNodes=new Map,this.latestValues=t,this.root=n?n.root||n:this,this.path=n?[...n.path,n]:[],this.parent=n,this.depth=n?n.depth+1:0;for(let t=0;t<this.path.length;t++)this.path[t].shouldResetTransform=!0;this.root===this&&(this.nodes=new Lr)}addEventListener(t,e){return this.eventHandlers.has(t)||this.eventHandlers.set(t,new d),this.eventHandlers.get(t).add(e)}notifyListeners(t,...e){this.eventHandlers.get(t)?.notify(...e)}hasListeners(t){return this.eventHandlers.has(t)}mount(e){if(this.instance)return;this.isSVG=bs(e)&&!Oo(e),this.instance=e;const{layoutId:n,layout:i,visualElement:s}=this.options;if(s&&!s.current&&s.mount(e),this.root.nodes.add(this),this.parent?.children.add(this),this.root.hasTreeAnimated&&(i||n)&&(this.isLayoutDirty=!0),t){let n,i=0;const s=()=>this.root.updateBlockedByResize=!1;Kt.read(()=>{i=window.innerWidth}),t(e,()=>{const t=window.innerWidth;t!==i&&(i=t,this.root.updateBlockedByResize=!0,n?.(),n=jo(s,250),jr.hasAnimatedSinceResize&&(jr.hasAnimatedSinceResize=!1,this.nodes.forEach(Qr)))})}n&&this.root.registerSharedNode(n,this),this.addLayoutListener()}addLayoutListener(){const{layoutId:t,layout:e,visualElement:n,animate:i}=this.options;this.instance&&!this.hasLayoutListener&&!1!==i&&n&&(t||e)&&(this.hasLayoutListener=!0,this.addEventListener("didUpdate",({delta:t,hasLayoutChanged:e,hasRelativeLayoutChanged:i,layout:s})=>{if(this.isAnimationBlocked)return this.target=void 0,void(this.relativeTarget=void 0);const o=this.options.transition||n.getDefaultTransition()||aa,{onLayoutAnimationStart:r,onLayoutAnimationComplete:a}=n.getProps(),l=!this.targetLayout||!br(this.targetLayout,s),c=!e&&i;if(this.options.layoutRoot||this.resumeFrom||c||e&&(l||!this.currentAnimation)){this.resumeFrom&&(this.resumingFrom=this.resumeFrom,this.resumingFrom.resumingFrom=void 0);const e={...Ei(o,"layout"),onPlay:r,onComplete:a};(n.shouldReduceMotion||this.options.layoutRoot)&&(e.delay=0,e.type=!1),this.startAnimation(e),this.setAnimationOrigin(t,c,e.path)}else e||Qr(this),this.isLead()&&this.options.onExitComplete?.();this.targetLayout=s}))}unmount(){this.options.layoutId&&this.willUpdate(),this.root.nodes.remove(this),this.getStack()?.remove(this),this.parent?.children.delete(this),this.instance=void 0,this.eventHandlers.clear(),this.hasLayoutListener=!1,Yt(this.updateProjection)}blockUpdate(){this.updateManuallyBlocked=!0}unblockUpdate(){this.updateManuallyBlocked=!1}isUpdateBlocked(){return this.updateManuallyBlocked||this.updateBlockedByResize}startUpdate(){this.isUpdateBlocked()||(this.isUpdating=!0,this.nodes?.forEach(na),this.animationId++)}getTransformTemplate(){const{visualElement:t}=this.options;return t&&t.getProps().transformTemplate}willUpdate(t=!0){if(this.root.hasTreeAnimated=!0,this.root.isUpdateBlocked())return void this.options.onExitComplete?.();if(window.MotionCancelOptimisedAnimation&&!this.hasCheckedOptimisedAppear&&Wr(this),!this.root.isUpdating&&this.root.startUpdate(),this.isLayoutDirty)return;Fr(this),this.isLayoutDirty=!0;for(let t=0;t<this.path.length;t++){const e=this.path[t];e.shouldResetTransform=!0,Fr(e),"string"!=typeof e.latestValues.x&&"string"!=typeof e.latestValues.y||(e.isLayoutDirty=!0),e.updateScroll("snapshot"),e.options.layoutRoot&&e.willUpdate(!1),e.isAnimationBlocked&&(e.dragSnapshot||(e.dragSnapshot=e.measure()),this.dragAncestor=e)}const{layoutId:e,layout:n}=this.options;if(void 0===e&&!n)return;const i=this.getTransformTemplate();this.prevTransformTemplateValue=i?i(this.latestValues,""):void 0,this.updateSnapshot(),t&&this.notifyListeners("willUpdate")}update(){this.updateScheduled=!1;if(this.isUpdateBlocked()){const t=this.updateBlockedByResize;return this.unblockUpdate(),this.updateBlockedByResize=!1,this.clearAllSnapshots(),t&&this.nodes.forEach(qr),void this.nodes.forEach(Gr)}if(this.animationId<=this.animationCommitId)return void this.nodes.forEach(Hr);this.animationCommitId=this.animationId,this.isUpdating?(this.isUpdating=!1,this.nodes.forEach(_r),this.nodes.forEach(Zr),this.nodes.forEach(Jr),this.nodes.forEach($r),this.nodes.forEach(zr)):this.nodes.forEach(Hr),this.clearAllSnapshots();const t=U.now();F.delta=i(0,1e3/60,t-F.timestamp),F.timestamp=t,F.isProcessing=!0,Xt.update.process(F),Xt.preRender.process(F),Xt.render.process(F),F.isProcessing=!1}didUpdate(){this.updateScheduled||(this.updateScheduled=!0,ko.read(this.scheduleUpdate))}clearAllSnapshots(){this.nodes.forEach(Xr),this.sharedNodes.forEach((t,e)=>t.members.length?t.removeLeadSnapshot():this.sharedNodes.delete(e))}scheduleUpdateProjection(){this.projectionUpdateScheduled||(this.projectionUpdateScheduled=!0,Kt.preRender(this.updateProjection,!1,!0))}scheduleCheckAfterUnmount(){Kt.postRender(()=>{this.isLayoutDirty?this.root.didUpdate():this.root.checkUpdateFailed()})}updateSnapshot(){if(!this.snapshot&&this.instance&&(this.snapshot=this.measure(),!this.snapshot||Ho(this.snapshot.measuredBox.x)||Ho(this.snapshot.measuredBox.y)||(this.snapshot=void 0),this.snapshot)){const{visualElement:t}=this.options,e="running"===this.currentAnimation?.state,n=e&&this.animationEdges;e&&this.relativeTarget&&(this.snapshot.relativeVelocity=this.relativeVelocity?.slice()||[]);const i=n&&this.motionValue?.getVelocity()||0,s=[0,1,2,3,4,5].map(e=>(e<4?n&&(this.edgeValues?this.edgeVelocity(e):-n[e]*i/1e3):t?.getValue(e<5?"x":"y")?.getVelocity())||0);s.some(Boolean)&&(this.snapshot.velocity=s)}}updateLayout(){if(!this.instance)return;if(this.updateScroll(),!(this.options.alwaysMeasureLayout&&this.isLead()||this.isLayoutDirty))return;if(this.resumeFrom&&!this.resumeFrom.instance)for(let t=0;t<this.path.length;t++){this.path[t].updateScroll()}const t=this.layout;this.layout=this.measure(!1),this.layoutCorrected||(this.layoutCorrected={x:{min:0,max:0},y:{min:0,max:0}}),this.isLayoutDirty=!1,this.projectionDelta=void 0,this.notifyListeners("measure",this.layout.layoutBox);const{visualElement:e}=this.options;e?.notify("LayoutMeasure",this.layout.layoutBox,t?.layoutBox)}updateScroll(t="measure"){const{scroll:e,instance:i}=this,{animationId:o}=this.root;if(this.options.layoutScroll&&i&&(!e||e.animationId!==o||e.phase!==t)){const r=s(i);this.scroll={animationId:o,phase:t,isRoot:r,offset:n(i),wasRoot:e?e.isRoot:r}}}resetTransform(){if(!o)return;const t=this.isLayoutDirty||this.shouldResetTransform||this.options.alwaysMeasureLayout;t&&Fr(this);const e=this.projectionDelta&&!vr(this.projectionDelta),n=this.getTransformTemplate(),i=n?n(this.latestValues,""):void 0,s=i!==this.prevTransformTemplateValue;t&&this.instance&&(e||io(this.latestValues)||s)&&(o(this.instance,i),this.shouldResetTransform=!1,this.scheduleRender())}measure(t=!0){const e=this.measurePageBox();let n=this.removeElementScroll(e);return t&&(n=this.removeTransform(n)),dr(n),{animationId:this.root.animationId,measuredBox:e,layoutBox:n,latestValues:{},source:this.id}}measurePageBox(){const{visualElement:t}=this.options;if(!t)return{x:{min:0,max:0},y:{min:0,max:0}};const e=t.measureViewportBox();if(!(this.scroll?.wasRoot||this.path.some(ua))){const{scroll:t}=this.root;t&&(fo(e.x,t.offset.x),fo(e.y,t.offset.y))}return e}removeElementScroll(t){const e={x:{min:0,max:0},y:{min:0,max:0}};if(Go(e,t),this.scroll?.wasRoot)return e;for(let n=0;n<this.path.length;n++){const i=this.path[n],{scroll:s,options:o}=i;i!==this.root&&s&&o.layoutScroll&&(s.wasRoot&&Go(e,t),fo(e.x,s.offset.x),fo(e.y,s.offset.y))}return e}applyTransform(t,e=!1,n,i,s=0){const o=n||{x:{min:0,max:0},y:{min:0,max:0}};Go(o,t);for(let t=s;t<this.path.length;t++){const n=this.path[t];!e&&n.options.layoutScroll&&n.scroll&&n!==n.root&&(fo(o.x,-n.scroll.offset.x),fo(o.y,-n.scroll.offset.y)),io(n.latestValues)&&vo(o,n.latestValues,n.layout?.layoutBox)}return!i&&io(this.latestValues)&&vo(o,this.latestValues,this.layout?.layoutBox),o}removeTransform(t){const e={x:{min:0,max:0},y:{min:0,max:0}};Go(e,t);for(let t=0;t<this.path.length;t++){const n=this.path[t];if(!io(n.latestValues))continue;let i;n.instance&&(eo(n.latestValues)&&n.updateSnapshot(),i=gr(),Go(i,n.measurePageBox())),lr(e,n.latestValues,n.snapshot?.layoutBox,i)}return io(this.latestValues)&&lr(e,this.latestValues),e}setTargetDelta(t){this.targetDelta=t,this.root.scheduleUpdateProjection(),this.isProjectionDirty=!0}setOptions(t){this.options={...this.options,...t,crossfade:void 0===t.crossfade||t.crossfade},this.addLayoutListener()}clearMeasurements(){this.scroll=void 0,this.layout=void 0,this.snapshot=void 0,this.prevTransformTemplateValue=void 0,this.targetDelta=void 0,this.target=void 0,this.isLayoutDirty=!1}forceRelativeParentToResolveTarget(){this.relativeParent&&this.relativeParent.resolvedRelativeTargetAt!==F.timestamp&&this.relativeParent.resolveTargetDelta(!0)}resolveTargetDelta(t=!1){const e=this.getLead();this.isProjectionDirty||(this.isProjectionDirty=e.isProjectionDirty),this.isTransformDirty||(this.isTransformDirty=e.isTransformDirty),this.isSharedProjectionDirty||(this.isSharedProjectionDirty=e.isSharedProjectionDirty);const n=Boolean(this.resumingFrom)||this!==e;if(!(t||n&&this.isSharedProjectionDirty||this.isProjectionDirty||this.parent?.isProjectionDirty||this.attemptToResolveRelativeTarget||this.root.updateBlockedByResize))return;const{layout:i,layoutId:s}=this.options;if(!this.layout||!i&&!s)return;this.resolvedRelativeTargetAt=F.timestamp;const o=this.getClosestProjectingParent();this.targetDelta||this.relativeTarget||(!1!==this.options.layoutAnchor&&o&&o.layout?this.createRelativeTarget(o,this.layout.layoutBox,o.layout.layoutBox):this.removeRelativeTarget()),(this.relativeTarget||this.targetDelta)&&(this.target||(this.target={x:{min:0,max:0},y:{min:0,max:0}},this.targetWithTransforms={x:{min:0,max:0},y:{min:0,max:0}}),this.relativeTarget&&this.relativeTargetOrigin&&this.relativeParent&&this.relativeParent.target?(this.forceRelativeParentToResolveTarget(),tr(this.target,this.relativeTarget,this.relativeParent.target,this.options.layoutAnchor||void 0)):this.targetDelta?(Boolean(this.resumingFrom)?this.applyTransform(this.layout.layoutBox,!1,this.target,!0):Go(this.target,this.layout.layoutBox),uo(this.target,this.targetDelta)):Go(this.target,this.layout.layoutBox),this.attemptToResolveRelativeTarget&&(this.attemptToResolveRelativeTarget=!1,!1!==this.options.layoutAnchor&&o&&(!o.resumingFrom==!this.resumingFrom||o.options.layoutRoot&&!o.resumingFrom)&&!o.options.layoutScroll&&o.target&&1!==this.animationProgress?this.createRelativeTarget(o,this.target,o.target):this.relativeParent=this.relativeTarget=void 0),Lo.countProjection?.(1))}getClosestProjectingParent(){if(this.parent&&!eo(this.parent.latestValues)&&!oo(this.parent.latestValues))return this.parent.isProjecting()?this.parent:this.parent.getClosestProjectingParent()}isProjecting(){return Boolean((this.relativeTarget||this.targetDelta||this.options.layoutRoot)&&this.layout)}createRelativeTarget(t,e,n){this.relativeParent=t,this.forceRelativeParentToResolveTarget(),this.relativeTarget={x:{min:0,max:0},y:{min:0,max:0}},this.relativeTargetOrigin={x:{min:0,max:0},y:{min:0,max:0}},nr(this.relativeTargetOrigin,e,n,this.options.layoutAnchor||void 0),Go(this.relativeTarget,this.relativeTargetOrigin)}removeRelativeTarget(){this.relativeParent=this.relativeTarget=void 0}calcProjection(){const t=this.getLead(),e=Boolean(this.resumingFrom)||this!==t;let n=!0;if((this.isProjectionDirty||this.parent?.isProjectionDirty)&&(n=!1),e&&(this.isSharedProjectionDirty||this.isTransformDirty)&&(n=!1),this.resolvedRelativeTargetAt===F.timestamp&&(n=!1),n)return;const{layout:i,layoutId:s}=this.options;if(this.isTreeAnimating=Boolean(this.parent?.isTreeAnimating||this.currentAnimation||this.pendingAnimation),this.isTreeAnimating||(this.targetDelta=this.relativeTarget=void 0),!this.layout||!i&&!s)return;Go(this.layoutCorrected,this.layout.layoutBox);const o=this.treeScale.x,r=this.treeScale.y;mo(this.layoutCorrected,this.treeScale,this.path,e&&(!(t.relativeTarget&&!t.relativeParent.resumingFrom)||t.relativeParent)),!t.layout||t.target||1===this.treeScale.x&&1===this.treeScale.y||(t.target=t.layout.layoutBox,t.targetWithTransforms={x:{min:0,max:0},y:{min:0,max:0}});const{target:a}=t;a?(this.projectionDelta&&this.prevProjectionDelta?(qo(this.prevProjectionDelta.x,this.projectionDelta.x),qo(this.prevProjectionDelta.y,this.projectionDelta.y)):this.createProjectionDeltas(),Jo(this.projectionDelta,this.layoutCorrected,a,this.latestValues),this.treeScale.x===o&&this.treeScale.y===r&&Pr(this.projectionDelta.x,this.prevProjectionDelta.x)&&Pr(this.projectionDelta.y,this.prevProjectionDelta.y)||(this.hasProjected=!0,this.scheduleRender(),this.notifyListeners("projectionUpdate",a)),Lo.countProjection?.(2)):this.prevProjectionDelta&&(this.createProjectionDeltas(),this.scheduleRender())}hide(){this.isVisible=!1}show(){this.isVisible=!0}scheduleRender(t=!0){this.options.visualElement?.scheduleRender(),t&&this.getStack()?.scheduleRender(),this.resumingFrom&&!this.resumingFrom.instance&&(this.resumingFrom=void 0)}createProjectionDeltas(){this.prevProjectionDelta={x:{translate:0,scale:1,origin:0,originPoint:0},y:{translate:0,scale:1,origin:0,originPoint:0}},this.projectionDelta={x:{translate:0,scale:1,origin:0,originPoint:0},y:{translate:0,scale:1,origin:0,originPoint:0}},this.projectionDeltaWithTransform={x:{translate:0,scale:1,origin:0,originPoint:0},y:{translate:0,scale:1,origin:0,originPoint:0}}}setAnimationOrigin(t,e=!1,n){const i=this.snapshot,s=i?i.latestValues:{},o={...this.latestValues},r={x:{translate:0,scale:1,origin:0,originPoint:0},y:{translate:0,scale:1,origin:0,originPoint:0}};this.relativeParent&&this.relativeParent.options.layoutRoot||(this.relativeTarget=this.relativeTargetOrigin=void 0),this.attemptToResolveRelativeTarget=!e;const a={x:{min:0,max:0},y:{min:0,max:0}},l=i?.source!==this.layout?.source,c=this.getStack(),u=!c||c.members.length<=1,h=Boolean(l&&!u&&!0===this.options.crossfade&&!this.path.some(ra));let d;this.animationProgress=0;const p=n?.interpolateProjection(t),m=this.layout?.layoutBox;let f=m&&[m.x.min,m.x.max,m.y.min,m.y.max].map((e,n)=>{const{translate:i,scale:s,originPoint:o}=t[n<2?"x":"y"];return(e-o)*(s-1)+i});f?.every(isFinite)||(f=void 0),this.animationEdges=f,this.edgeValues=this.startVelocity=this.impulse=this.relativeVelocity=this.relativeStart=void 0;const g=i?.velocity,y=i?.relativeVelocity||g;if(y?.slice(0,4).some(Boolean)&&this.getClosestProjectingParent()&&(this.relativeStart=y),g&&f){const e=g.slice(0,4).map((t,e)=>t+(l?g[4+(e>>1)]:0));e.some(Boolean)&&(this.startVelocity=p?((t,e,{x:n,y:i})=>{const s=t*t+e*e;return s<1?0:-1e3*(n*t+i*e)/s})(t.x.translate,t.y.translate,{x:(e[0]+e[1])/2,y:(e[2]+e[3])/2}):e)}this.mixTargetDelta=e=>{const n=e/1e3,i=p?.(n),c=this.edgeValues;for(let e=0;e<2;e++){const i=e?"y":"x";c?ia(r[i],t[i],this.layout.layoutBox[i],c[2*e],c[2*e+1]):sa(r[i],t[i],n)}if(i&&(r.x.translate=i.x,r.y.translate=i.y),this.setTargetDelta(r),this.relativeTarget&&this.relativeTargetOrigin&&this.layout&&this.relativeParent&&this.relativeParent.layout){nr(a,this.layout.layoutBox,this.relativeParent.layout.layoutBox,this.options.layoutAnchor||void 0);const t=this.relativeTargetOrigin,e=a;if(function(t,e,n,i){oa(t.x,e.x,n.x,i),oa(t.y,e.y,n.y,i)}(this.relativeTarget,t,e,n),this.isSpringLayout){const t=this.relativeTarget,e=this.impulse||0,n=this.relativeStart,i=U.now(),s=(i-this.relativeTime)/1e3;this.relativeTime=i;const o=this.relativeVelocity||(this.relativeVelocity=[0,0,0,0]);for(let i=0;i<4;i++){const r=i<2?"x":"y",a=1&i?"max":"min";n&&(t[r][a]+=n[i]*e),d&&s>0&&(o[i]=(t[r][a]-d[r][a])/s)}}d&&wr(this.relativeTarget,d)&&(this.isProjectionDirty=!1),d||(d={x:{min:0,max:0},y:{min:0,max:0}}),Go(d,this.relativeTarget)}l&&(this.animationValues=o,Uo(o,s,this.latestValues,n,h,u)),void 0!==i?.rotate&&(this.animationValues||(this.animationValues=o),this.animationValues.pathRotation=i.rotate),this.root.scheduleUpdateProjection(),this.scheduleRender(),this.animationProgress=n},this.mixTargetDelta(this.options.layoutRoot?1e3:0)}startAnimation(t){this.notifyListeners("animationStart");const e=this.isSpringLayout="spring"===t.type;this.currentAnimation?.stop(),this.resumingFrom?.currentAnimation?.stop(),this.resumingFrom&&(this.resumingFrom.edgeValues=void 0),this.pendingAnimation&&(Yt(this.pendingAnimation),this.pendingAnimation=void 0),this.pendingAnimation=Kt.update(()=>{jr.hasAnimatedSinceResize=!0,this.motionValue||(this.motionValue=Ai(0)),this.motionValue.jump(0,!1);const n=this.startVelocity;this.startVelocity=void 0;let s=t,o=0;if(e){if("auto"===t.mass){const e=this.layout?.layoutBox;s=((t,e=300)=>{const n=i(.25,2,e/300),{stiffness:s,damping:o}=re({...t,duration:t.duration&&p(t.duration)});return{...t,stiffness:s,damping:o*Math.sqrt(n),mass:n}})(t,e&&Math.sqrt(Ho(e.x)*Ho(e.y)))}const e=this.relativeStart;if((n||e)&&!t.repeat)if("number"==typeof n)o=n;else{const t=n&&this.animationEdges;s={...s,type:i=>{const s=[i.velocity,...n||[]].map((e,n)=>le({...i,keyframes:n?[t[n-1],0]:i.keyframes,velocity:e})),o=s.length;e&&s.push(le({...i,keyframes:[0,0],velocity:1e3,restDelta:.5,restSpeed:5}));let r=0;const a=[],l={calculatedDuration:null,next:e=>{r=e;const n=s[0].next(e);let i=n.done;for(let t=1;t<s.length;t++){const{value:n,done:r}=s[t].next(e);t<o?a[t-1]=n:this.impulse=n/1e3,i=i&&r}return t&&(this.edgeValues=a),n.done=i,n}};return l.calculatedDuration=_t(l),l.next(0),this.edgeVelocity=t=>s[t+1].velocity(r),l}}}}const r=Co(this.motionValue,[0,1e3],{...s,velocity:o,isSync:!0,onUpdate:e=>{this.mixTargetDelta(e),t.onUpdate&&t.onUpdate(e)},onComplete:()=>{t.onComplete&&t.onComplete(),this.completeAnimation()}});this.currentAnimation=r,function(t,e){const n=globalThis.__MOTION_INSPECT__;if(n)try{n({...Te("layout-animation-start",t),node:e})}catch{}}(this.currentAnimation,this),this.resumingFrom&&(this.resumingFrom.currentAnimation=this.currentAnimation),this.pendingAnimation=void 0})}completeAnimation(){this.resumingFrom&&(this.resumingFrom.currentAnimation=void 0,this.resumingFrom.preserveOpacity=void 0);const t=this.getStack();t&&t.exitAnimationComplete(),this.resumingFrom=this.currentAnimation=this.animationValues=this.edgeValues=this.edgeVelocity=this.impulse=void 0,this.notifyListeners("animationComplete")}finishAnimation(){this.currentAnimation&&(this.edgeValues=this.impulse=void 0,this.mixTargetDelta?.(1e3),this.currentAnimation.stop()),this.completeAnimation()}applyTransformsToTarget(){const t=this.getLead(),{targetWithTransforms:e,layout:n,latestValues:i}=t;let{target:s}=t;if(e&&s&&n){if(this!==t&&this.layout&&n&&ca(this.options.animationType,this.layout.layoutBox,n.layoutBox)){const{layoutBox:t}=this.layout,e=s;s=this.target||{x:{min:0,max:0},y:{min:0,max:0}},la(s.x,e.x,t.x),la(s.y,e.y,t.y)}Go(e,s),vo(e,i),Jo(this.projectionDeltaWithTransform,this.layoutCorrected,e,i)}}registerSharedNode(t,e){this.sharedNodes.has(t)||this.sharedNodes.set(t,new Ar);this.sharedNodes.get(t).add(e);const n=e.options.initialPromotionConfig;e.promote({transition:n?.transition,preserveFollowOpacity:n?.shouldPreserveFollowOpacity?n.shouldPreserveFollowOpacity(e):void 0})}isLead(){const t=this.getStack();return!t||t.lead===this}getLead(){const{layoutId:t}=this.options;return t&&this.getStack()?.lead||this}getPrevLead(){const{layoutId:t}=this.options;return t?this.getStack()?.prevLead:void 0}getStack(){const{layoutId:t}=this.options;if(t)return this.root.sharedNodes.get(t)}promote({needsReset:t,transition:e,preserveFollowOpacity:n}={}){this.getStack()?.promote(this,n),t&&(this.projectionDelta=void 0,this.needsReset=!0),e&&this.setOptions({transition:e})}relegate(){return this.getStack()?.relegate(this)||!1}resetSkewAndRotation(){const{visualElement:t}=this.options;if(!t)return;const{latestValues:e}=t;if(!so(e))return;const n={};for(let e=0;e<Br.length;e++)Ir(Br[e],t,n,this.animationValues);for(let e=0;e<no.length;e++)Ir(no[e],t,n,this.animationValues);t.render();for(const e in n)t.setStaticValue(e,n[e]),this.animationValues&&(this.animationValues[e]=n[e]);t.scheduleRender()}applyProjectionStyles(t,e){if(!this.instance||this.isSVG)return;const n=this.getLead();if(!this.isVisible&&n!==this)return void(t.visibility="hidden");const i=this.getTransformTemplate();if(this.needsReset)return this.needsReset=!1,t.visibility="",t.opacity="",t.pointerEvents=Io(e?.pointerEvents)||"",void(t.transform=i?i(this.latestValues,""):"none");if(!this.projectionDelta||!this.layout||!n.target)return(this.options.layoutId||this.needsShow)&&(this.needsShow=!1,t.visibility="",t.opacity=void 0!==this.latestValues.opacity?this.latestValues.opacity:1,t.pointerEvents=Io(e?.pointerEvents)||""),void(this.hasProjected&&!io(this.latestValues)&&(t.transform=i?i({},""):"none",this.hasProjected=!1));t.visibility="";const s=n.animationValues||n.latestValues;this.applyTransformsToTarget();let o=Dr(this.projectionDeltaWithTransform,this.treeScale,s);i&&(o=i(s,o)),t.transform=o;const{x:r,y:a}=this.projectionDelta;t.transformOrigin=`${100*r.origin}% ${100*a.origin}% 0`,n.animationValues?t.opacity=n===this?s.opacity??this.latestValues.opacity??1:this.preserveOpacity?this.latestValues.opacity:s.opacityExit:t.opacity=n===this?void 0!==s.opacity?s.opacity:"":void 0!==s.opacityExit?s.opacityExit:0;for(const e in Ro){if(void 0===s[e])continue;const{correct:i,applyTo:r,isCSSVariable:a}=Ro[e],l="none"===o?s[e]:i(s[e],n);if(r){const e=r.length;for(let n=0;n<e;n++)t[r[n]]=l}else a?this.options.visualElement.renderState.vars[e]=l:t[e]=l}this.options.layoutId&&(t.pointerEvents=n===this?Io(e?.pointerEvents)||"":"none")}clearSnapshot(){this.resumeFrom=this.snapshot=this.dragSnapshot=this.dragAncestor=void 0}resetTree(){this.root.nodes.forEach(t=>t.currentAnimation?.stop()),this.root.nodes.forEach(Gr),this.root.sharedNodes.clear()}}}function $r(t){t.updateLayout(),function(t){const{snapshot:e,dragAncestor:n}=t,i=n?.isAnimationBlocked&&n.layout;if(!e||!i||t.resumeFrom||t.isAnimationBlocked)return;const s=n.dragSnapshot;Cr(t=>fo(e.layoutBox[t],i.layoutBox[t].min-s.layoutBox[t].min))}(t)}function zr(t){const e=t.resumeFrom?.snapshot||t.snapshot;if(t.isLead()&&t.layout&&e&&t.hasListeners("didUpdate")){const{layoutBox:n,measuredBox:i}=t.layout,{animationType:s}=t.options,o=e.source!==t.layout.source,r=(i,o)=>{if("size"===s)Cr(t=>{const e=Ho(i[t]);i[t].min=o[t].min,i[t].max=i[t].min+e});else if("x"===s||"y"===s){const t="x"===s?"y":"x";Xo(i[t],o[t])}else ca(s,e.layoutBox,n)&&Cr(e=>{const n=Ho(o[e]);i[e].max=i[e].min+n,t.relativeTarget&&!t.currentAnimation&&(t.isProjectionDirty=!0,t.relativeTarget[e].max=t.relativeTarget[e].min+n)})},a=o?e.measuredBox:e.layoutBox;r(a,n);const l={x:{translate:0,scale:1,origin:0,originPoint:0},y:{translate:0,scale:1,origin:0,originPoint:0}};Jo(l,n,e.layoutBox);const c={x:{translate:0,scale:1,origin:0,originPoint:0},y:{translate:0,scale:1,origin:0,originPoint:0}};Jo(c,o?t.applyTransform(i,!0):n,a);const u=!vr(l);let h=!1;const d=t.getClosestProjectingParent();if((!o||d?.options.layoutRoot&&t.resumeFrom?.path.includes(d))&&d&&!d.resumeFrom){const{snapshot:i,layout:s}=d;if(i&&s){const a=t.options.layoutAnchor||void 0,l={x:{min:0,max:0},y:{min:0,max:0}};nr(l,o?t.resumeFrom.applyTransform(e.layoutBox,!0,void 0,!0,d.depth+1):e.layoutBox,i.layoutBox,a);const c={x:{min:0,max:0},y:{min:0,max:0}};nr(c,n,s.layoutBox,a),o&&r(l,c),br(l,c)||(h=!0),d.options.layoutRoot&&(t.relativeTarget=c,t.relativeTargetOrigin=l,t.relativeParent=d)}}t.notifyListeners("didUpdate",{layout:n,snapshot:e,delta:c,layoutDelta:l,hasLayoutChanged:u,hasRelativeLayoutChanged:h})}else t.isLead()&&t.options.onExitComplete?.();t.options.transition=void 0}function Kr(t){Lo.countProjection?.(0),t.parent&&(t.isProjecting()||(t.isProjectionDirty=t.parent.isProjectionDirty),t.isSharedProjectionDirty||(t.isSharedProjectionDirty=Boolean(t.isProjectionDirty||t.parent.isProjectionDirty||t.parent.isSharedProjectionDirty)),t.isTransformDirty||(t.isTransformDirty=t.parent.isTransformDirty))}function Yr(t){t.isProjectionDirty=t.isSharedProjectionDirty=t.isTransformDirty=!1}function Xr(t){t.clearSnapshot()}function Gr(t){t.clearMeasurements()}function qr(t){t.isLayoutDirty=!0,t.updateLayout()}function Hr(t){t.isLayoutDirty=!1}function _r(t){t.isAnimationBlocked&&t.layout&&!t.isLayoutDirty&&(t.snapshot=t.dragSnapshot||t.layout,t.isLayoutDirty=!0)}function Zr(t){t.relativeTarget&&t.relativeParent?.isLayoutDirty&&(t.currentAnimation?t.isLayoutDirty=!0:(t.targetDelta=void 0,t.removeRelativeTarget()))}function Jr(t){const{visualElement:e}=t.options;e?.getProps().onBeforeLayoutMeasure&&e.notify("BeforeLayoutMeasure"),t.resetTransform()}function Qr(t){t.finishAnimation(),t.targetDelta=t.relativeTarget=t.target=void 0,t.isProjectionDirty=!0}function ta(t){t.resolveTargetDelta()}function ea(t){t.calcProjection()}function na(t){t.resetSkewAndRotation()}function ia(t,e,n,i,s){const o=n.max-n.min,r=o?Math.max(0,(o+s-i)/o):1,a=t.originPoint=e.originPoint;t.origin=e.origin,t.scale=r,t.translate=n.min+i-(a+(n.min-a)*r)}function sa(t,e,n){t.translate=Vt(e.translate,0,n),t.scale=Vt(e.scale,1,n),t.origin=e.origin,t.originPoint=e.originPoint}function oa(t,e,n,i){t.min=Vt(e.min,n.min,i),t.max=Vt(e.max,n.max,i)}function ra(t){return void 0!==t.animationValues?.opacityExit}const aa={duration:.45,ease:[.4,0,.1,1]};function la(t,e,n){t.max=Ho(n)+(t.min=e.min)}function ca(t,e,n){return"position"===t||"preserve-aspect"===t&&!_o(Sr(e),Sr(n),.2)}function ua(t){return t!==t.root&&t.scroll?.wasRoot}function ha(t,e,n,i={passive:!0}){return t.addEventListener(e,n,i),()=>t.removeEventListener(e,n,i)}const da=Ur({attachResizeListener:(t,e)=>ha(t,"resize",e),measureScroll:To,checkIsScrollRoot:()=>!0}),pa={current:void 0},ma=Ur({measureScroll:t=>({x:t.scrollLeft,y:t.scrollTop}),defaultParent:()=>{if(!pa.current){const t=new da({});t.mount(window),t.setOptions({layoutScroll:!0}),pa.current=t}return pa.current},resetTransform:(t,e)=>{t.style.transform=void 0!==e?e:"none"},checkIsScrollRoot:t=>"fixed"===window.getComputedStyle(t).position}),fa=new WeakMap;function ga(t){return null!==t&&"object"==typeof t&&"function"==typeof t.start}function ya(t){return"string"==typeof t||Array.isArray(t)}const va=["animate","whileInView","whileFocus","whileHover","whileTap","whileDrag","whilePinch","exit"],xa=["initial"].concat(va);function wa(t){if(ga(t.animate))return!0;for(let e=0;e<xa.length;e++)if(ya(t[xa[e]]))return!0;return!1}function Ta(t){return Boolean(wa(t)||t.variants)}function ba(t,e,n){for(const i in e){const s=e[i],o=n[i];if(Hi(s))t.addValue(i,s);else if(Hi(o))t.addValue(i,Ai(s,{owner:t}));else if(o!==s)if(t.hasValue(i)){const e=t.getValue(i);!0===e.liveStyle?e.jump(s):e.hasAnimated||e.set(s)}else{const e=t.getStaticValue(i);t.addValue(i,Ai(void 0!==e?e:s,{owner:t}))}}for(const i in n)void 0===e[i]&&t.removeValue(i);return e}const Sa={current:null},Pa={current:!1},Aa="undefined"!=typeof window;function Ma(){if(Pa.current=!0,Aa)if(window.matchMedia){const t=window.matchMedia("(prefers-reduced-motion)"),e=()=>Sa.current=t.matches;t.addEventListener("change",e),e()}else Sa.current=!1}const Ea=["AnimationStart","AnimationComplete","Update","BeforeLayoutMeasure","LayoutMeasure","LayoutAnimationStart","LayoutAnimationComplete"];let Va={};class ka{scrapeMotionValuesFromProps(t,e,n){return{}}constructor({parent:t,props:e,presenceContext:n,reducedMotionConfig:i,skipAnimations:s,blockInitialAnimation:o,visualState:r},a={}){this.current=null,this.children=new Set,this.isVariantNode=!1,this.isControllingVariants=!1,this.shouldReduceMotion=null,this.shouldSkipAnimations=!1,this.values=new Map,this.KeyframeResolver=yn,this.features={},this.valueSubscriptions=new Map,this.prevMotionValues={},this.hasBeenMounted=!1,this.events={},this.propEventSubscriptions={},this.notifyUpdate=()=>this.notify("Update",this.latestValues),this.render=()=>{this.current&&(this.triggerBuild(),this.renderInstance(this.current,this.renderState,this.props.style,this.projection))},this.renderScheduledAt=0,this.scheduleRender=()=>{const t=U.now();this.renderScheduledAt<t&&(this.renderScheduledAt=t,Kt.render(this.render,!1,!0))};const{latestValues:l,renderState:c}=r;this.latestValues=l,this.baseTarget={...l},this.initialValues=e.initial?{...l}:{},this.renderState=c,this.parent=t,this.props=e,this.presenceContext=n,this.depth=t?t.depth+1:0,this.reducedMotionConfig=i,this.skipAnimationsConfig=s,this.options=a,this.blockInitialAnimation=Boolean(o),this.isControllingVariants=wa(e),this.isVariantNode=Ta(e),this.isVariantNode&&(this.variantChildren=new Set),this.manuallyAnimateOnMount=Boolean(t&&t.current);const{willChange:u,...h}=this.scrapeMotionValuesFromProps(e,{},this);for(const t in h){const e=h[t];void 0!==l[t]&&Hi(e)&&e.set(l[t])}}mount(t){const e=this.presenceContext;if(this.hasBeenMounted&&!1!==e?.isPresent&&!e?.keepValuesOnRemount)for(const t in this.initialValues)this.values.get(t)?.jump(this.initialValues[t]),this.latestValues[t]=this.initialValues[t];if(this.current=t,fa.set(t,this),this.projection?.instance||this.projection?.mount(t),this.isVariantNode&&!this.isControllingVariants){let t=this;do{t=!1!==t.props.inherit&&t.parent}while(t&&!t.isVariantNode);if(t){const{variantChildren:e}=t;e.add(this),this.removeFromVariantTree=()=>e.delete(this)}}this.values.forEach((t,e)=>this.bindToMotionValue(e,t)),"never"===this.reducedMotionConfig?this.shouldReduceMotion=!1:"always"===this.reducedMotionConfig?this.shouldReduceMotion=!0:(Pa.current||Ma(),this.shouldReduceMotion=Sa.current),this.shouldSkipAnimations=this.skipAnimationsConfig??!1,this.parent?.addChild(this),this.update(this.props,this.presenceContext),this.hasBeenMounted=!0}unmount(){this.projection?.unmount(),Yt(this.notifyUpdate),Yt(this.render),this.valueSubscriptions.forEach(t=>t()),this.valueSubscriptions.clear(),this.removeFromVariantTree?.(),this.parent?.removeChild(this);for(const t in this.events)this.events[t].clear();for(const t in this.features){const e=this.features[t];e&&(e.unmount(),e.isMounted=!1)}this.current=null}addChild(t){this.children.add(t),(this.enteringChildren||(this.enteringChildren=new Set)).add(t)}removeChild(t){this.children.delete(t),this.enteringChildren?.delete(t)}bindToMotionValue(t,e){if(this.valueSubscriptions.get(t)?.(),e.accelerate&&In.has(t)&&this.current instanceof HTMLElement){const{factory:n,keyframes:i,times:s,ease:o,duration:r}=e.accelerate,a=new Cn({element:this.current,name:t,keyframes:i,times:s,ease:o,duration:p(r)}),l=n(a);return void this.valueSubscriptions.set(t,()=>{l(),a.cancel()})}const n=tn.has(t);n&&this.onBindTransform&&this.onBindTransform();const i=e.on("change",e=>{this.latestValues[t]=e,this.props.onUpdate&&Kt.preRender(this.notifyUpdate),n&&(this.projection&&(this.projection.isTransformDirty=!0),_n.get(this.current)?.check()),this.scheduleRender()});let s;"undefined"!=typeof window&&window.MotionCheckAppearSync&&(s=window.MotionCheckAppearSync(this,t,e)),this.valueSubscriptions.set(t,()=>{i(),s?.()})}sortNodePosition(t){return this.current&&t.current&&this.sortInstanceNodePosition&&this.type===t.type?this.sortInstanceNodePosition(this.current,t.current):0}updateFeatures(){let t="animation";for(t in Va){const e=Va[t];if(!e)continue;const{isEnabled:n,Feature:i}=e;if(!this.features[t]&&i&&n(this.props)&&(this.features[t]=new i(this)),this.features[t]){const e=this.features[t];e.isMounted?e.update():(e.mount(),e.isMounted=!0)}}}triggerBuild(){this.build(this.renderState,this.latestValues,this.props)}measureViewportBox(){return this.current?this.measureInstanceViewportBox(this.current,this.props):{x:{min:0,max:0},y:{min:0,max:0}}}getStaticValue(t){return this.latestValues[t]}setStaticValue(t,e){this.latestValues[t]=e}update(t,e){const{transformTemplate:n,onUpdate:i}=this.props;(t.transformTemplate||n)&&this.scheduleRender(),(t.transformTemplate&&!n||t.onUpdate&&!i)&&_n.get(this.current)?.demote(),this.prevProps=this.props,this.props=t,this.prevPresenceContext=this.presenceContext,this.presenceContext=e;for(let e=0;e<Ea.length;e++){const n=Ea[e];this.propEventSubscriptions[n]?.(),delete this.propEventSubscriptions[n];const i=t["on"+n];i&&(this.propEventSubscriptions[n]=this.on(n,i))}this.prevMotionValues=ba(this,this.scrapeMotionValuesFromProps(t,this.prevProps||{},this),this.prevMotionValues),this.handleChildMotionValue?.()}getProps(){return this.props}getVariant(t){return this.props.variants?.[t]}getDefaultTransition(){return this.props.transition}getTransformPagePoint(){return this.props.transformPagePoint}addValue(t,e){const n=this.values.get(t);if(e!==n){n&&this.removeValue(t),this.bindToMotionValue(t,e),this.values.set(t,e);const i=e.get();void 0!==i&&(this.latestValues[t]=i)}}removeValue(t){this.values.delete(t),this.valueSubscriptions.get(t)?.(),this.valueSubscriptions.delete(t),delete this.latestValues[t],this.removeValueFromRenderState(t,this.renderState)}hasValue(t){return this.values.has(t)}getValue(t,e){let n=this.props.values?.[t];return n||(n=this.values.get(t),void 0===n&&void 0!==e&&(n=Ai(e??this.getDefaultValue?.(t),{owner:this}),this.addValue(t,n)),n)}readValue(t,e){let n=void 0===this.latestValues[t]&&this.current?this.getBaseTargetFromProps(this.props,t)??this.readValueFromInstance(this.current,t,this.options):this.latestValues[t];return null!=n&&("string"==typeof n&&(o(n)||a(n))?n=parseFloat(n):"number"!=typeof n&&!Pt.test(n)&&Pt.test(e)&&(n=Ue(t,e)),this.setBaseTarget(t,Hi(n)?n.get():n)),Hi(n)?n.get():n}setBaseTarget(t,e){this.baseTarget[t]=e}on(t,e){return(this.events[t]||(this.events[t]=new d)).add(e)}notify(t,...e){this.events[t]?.notify(...e)}scheduleRenderMicrotask(){ko.render(this.render)}}class Da extends ka{constructor(){super(...arguments),this.KeyframeResolver=us}sortInstanceNodePosition(t,e){return 2&t.compareDocumentPosition(e)?1:-1}getBaseTargetFromProps(t,e){const n=t.style;return n?n[e]:void 0}removeValueFromRenderState(t,{vars:e,style:n}){delete e[t],delete n[t]}handleChildMotionValue(){this.childSubscription&&(this.childSubscription(),delete this.childSubscription);const{children:t}=this.props;Hi(t)&&(this.childSubscription=t.on("change",t=>{this.current&&(this.current.textContent=`${t}`)}))}}function Ca(t,{style:e,vars:n},i,s){const o=t.style;let r;for(r in e)o[r]=e[r];for(r in s?.applyProjectionStyles(o,i),n)o.setProperty(r,n[r])}function Ra(t,{layout:e,layoutId:n}){return tn.has(t)||t.startsWith("origin")||(e||void 0!==n)&&(!!Ro[t]||"opacity"===t)}function La(t,e,n){const i=t.style,s=e?.style,o={};if(!i)return o;for(const e in i)(Hi(i[e])||s&&Hi(s[e])||Ra(e,t)||void 0!==n?.getValue(e)?.liveStyle)&&(o[e]=i[e]);return o}class ja extends Da{constructor(){super(...arguments),this.type="html",this.renderInstance=Ca}mount(t){super.mount(t)}readValueFromInstance(t,e){if(tn.has(e))return this.projection?.isProjecting?_e(e):Je(t,e);{const i=(n=t,window.getComputedStyle(n)),s=(K(e)?i.getPropertyValue(e):i[e])||0;return"string"==typeof s?s.trim():s}var n}measureInstanceViewportBox(t,{transformPagePoint:e}){return xo(t,e)}build(t,e,n){Fs(t,e,n.transformTemplate)}scrapeMotionValuesFromProps(t,e,n){return La(t,e,n)}}function Ba(t){let e=fa.get(t);return e||(e=new ja({props:{},presenceContext:null,visualState:{latestValues:{},renderState:{transform:{},transformOrigin:{},style:{},vars:{}}}},{allowProjection:!0}),Eo(t,e)),t.style.transform&&!io(e.latestValues)&&(t.style.transform=""),e}const Oa={},Ia={updateScroll:()=>{Ia.scroll||(Ia.scroll={offset:To()})}},Fa=t=>{const e=Ba(t),n=new d,i={instance:t,root:Ia,path:[Ia],setOptions:c,isProjecting:c,applyProjectionStyles:c,removeElementScroll:t=>t,updateLayout:()=>{const s=wo(t,Ia,e.getTransformPagePoint());dr(s),i.layout={layoutBox:s},n.notify()},addEventListener:(t,e)=>"measure"===t?n.add(e):c,unmount:()=>{i.instance=void 0,e.projection===i&&(e.projection=void 0)}};return e.projection=i,e.current||e.mount(t),[i,i.unmount]},Wa=t=>{const e=fa.get(t)?.projection;return e?.instance?[e,c]:(Oa.create||Fa)(t)},Na="[data-layout],[data-layout-id]",Ua=new WeakMap;let $a;function za(t){const e=[];return t instanceof HTMLElement&&t.matches(Na)&&e.push(t),t.querySelectorAll(Na).forEach(t=>{t instanceof HTMLElement&&e.push(t)}),e}function Ka(t,e){const n=t.getAttribute("data-layout");return{layoutId:t.getAttribute("data-layout-id")??void 0,layout:null!==n||void 0,animationType:n&&"true"!==n?n:"both",transition:e}}function Ya(t,e){let n=Ua.get(t);if(n)n.setOptions(Ka(t,e));else{const i=Ba(t);n=new ma(i.latestValues,function(t){let e=t.parentElement;for(;e;){const t=Ua.get(e);if(t?.instance)return t;e=e.parentElement}}(t)),i.projection=n,n.setOptions({...Ka(t,e),visualElement:i}),n.mount(t),Ua.set(t,n)}return n.isPresent=!0,n.options.onExitComplete&&n.setOptions({onExitComplete:void 0}),n}function Xa(t){const e=Ya(t);return[e,()=>Ua.get(t)===e&&Ga(t,e)]}function Ga(t,e){e.setOptions({onExitComplete:void 0});e.getStack()&&!e.isLead()||e.currentAnimation?.stop(),e.unmount(),Ua.delete(t)}function qa(){const t=$a;if(!t)return;$a=void 0,function(){if(F.isProcessing)return;const t=U.now();F.delta=i(0,1e3/60,t-F.timestamp),F.timestamp=t,F.isProcessing=!0,Xt.update.process(F),Xt.preRender.process(F),Xt.render.process(F),F.isProcessing=!1}();const e=new Map;for(const n of t)for(const t of n.collectTargets()){const i=e.get(t);i?i.push(n):e.set(t,[n])}const n=new Map;for(const t of(s=e.keys(),[...s].sort((t,e)=>t.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1))){const i=e.get(t),s=Ya(t,i[i.length-1].transitionFor(t));for(const e of i)e.adopt(t,s);n.set(t,s)}var s;n.forEach(t=>{t.isLayoutDirty=!1,t.willUpdate()});const o=[];for(const e of t){const t=e.runUpdate();t&&o.push(t)}const r=()=>{const e=new Set;for(const n of t)n.reconcileAdditions(e);for(const n of t)n.reconcileRemovals(e);let i;n.forEach(t=>i||(i=t.root));for(const e of t)i||(i=e.getRoot());i?.didUpdate(),ko.render(()=>{for(const e of t)e.finalize()})};o.length?Promise.all(o).then(r):r()}Oa.create=Xa;const Ha=qa;class _a{constructor(t,e,n){this.scope=t,this.updateDom=e,this.defaultOptions=n,this.sharedTransitions=new Map,this.notifyReady=()=>{},this.rejectReady=()=>{},this.tracked=new Map,this.restorePoints=new Map,this.readyPromise=new Promise((t,e)=>{this.notifyReady=t,this.rejectReady=e}),$a||($a=[],queueMicrotask(qa)),$a.push(this)}shared(t,e){return this.sharedTransitions.set(t,e),this}then(t,e){return this.readyPromise.then(t,e)}transitionFor(t){const e=t.getAttribute("data-layout-id");return e&&this.sharedTransitions.get(e)||this.defaultOptions}adopt(t,e){this.tracked.set(t,e),this.restorePoints.set(t,{parent:t.parentElement,next:t.nextSibling})}collectTargets(){return za(this.scope)}runUpdate(){try{const t=this.updateDom();if(t&&"function"==typeof t.then)return t.then(void 0,t=>{this.updateError=t})}catch(t){this.updateError=t}}reconcileAdditions(t){for(const e of za(this.scope)){if(this.tracked.has(e))continue;const n=Ya(e,this.transitionFor(e));this.adopt(e,n),n.options.layoutId&&t.add(n.options.layoutId)}}reconcileRemovals(t){this.tracked.forEach((e,n)=>{if(n.isConnected)return;const i=this.restorePoints.get(n);this.restorePoints.delete(n);const{layoutId:s}=e.options,o=e.getStack(),r=o&&o.members.some(t=>t!==e&&t.instance?.isConnected);if(s&&e.isLead()&&r&&!t.has(s)&&i&&i.parent.isConnected){if(i.parent.insertBefore(n,i.next?.parentNode===i.parent?i.next:null),e.isPresent=!1,e.setOptions({onExitComplete:()=>{n.remove(),Ga(n,e)}}),e.relegate())return;n.remove()}Ga(n,e),this.tracked.delete(n)})}getRoot(){let t;return this.tracked.forEach(e=>t||(t=e.root)),t}finalize(){if(this.updateError)return void this.rejectReady(this.updateError);const t=new Set;this.tracked.forEach(e=>{e.instance&&e.currentAnimation&&t.add(e.currentAnimation)}),this.notifyReady(new fi([...t]))}}function Za(t,e,n){if("function"==typeof t)return{scope:Ss.current?.root||document,updateDom:t,defaultOptions:e};return{scope:t instanceof Document?t:Es(t)[0]??document,updateDom:e,defaultOptions:n}}const Ja=t=>"mouse"===t.pointerType?"number"!=typeof t.button||t.button<=0:!1!==t.isPrimary;function Qa(t){return{point:{x:t.pageX,y:t.pageY}}}const tl=t=>e=>Ja(e)&&t(e,Qa(e));function el(t,e,n,i){return ha(t,e,tl(n),i)}const nl=new WeakMap;let il;const sl=(t,e,n)=>(i,s)=>s&&s[0]?s[0][t+"Size"]:bs(i)&&"getBBox"in i?i.getBBox()[e]:i[n],ol=sl("inline","width","offsetWidth"),rl=sl("block","height","offsetHeight");function al({target:t,borderBoxSize:e}){nl.get(t)?.forEach(n=>{n(t,{get width(){return ol(t,e)},get height(){return rl(t,e)}})})}function ll(t){t.forEach(al)}function cl(t,e){il||"undefined"!=typeof ResizeObserver&&(il=new ResizeObserver(ll));const n=Es(t);return n.forEach(t=>{let n=nl.get(t);n||(n=new Set,nl.set(t,n)),n.add(e),il?.observe(t)}),()=>{n.forEach(t=>{const n=nl.get(t);n?.delete(e),n?.size||il?.unobserve(t)})}}const ul=new Set;let hl;function dl(t){return ul.add(t),hl||(hl=()=>{const t={get width(){return window.innerWidth},get height(){return window.innerHeight}};ul.forEach(e=>e(t))},window.addEventListener("resize",hl)),()=>{ul.delete(t),ul.size||"function"!=typeof hl||(window.removeEventListener("resize",hl),hl=void 0)}}function pl(t,e){return Ps("function"==typeof t?dl(t):cl(t,e))}const ml=(t,e)=>Math.abs(t-e);function fl(t,e){const n=ml(t.x,e.x),i=ml(t.y,e.y);return Math.sqrt(n**2+i**2)}const gl=new Set(["auto","scroll"]);class yl{constructor(t,e,{transformPagePoint:n,contextWindow:i=window,dragSnapToOrigin:s=!1,distanceThreshold:o=3,element:r,immediate:a}={}){if(this.startEvent=null,this.lastMoveEvent=null,this.lastMoveEventInfo=null,this.lastRawMoveEventInfo=null,this.handlers={},this.contextWindow=window,this.scrollPositions=new Map,this.onElementScroll=t=>{this.handleScroll(t.target)},this.onWindowScroll=()=>{this.handleScroll(window)},this.updatePoint=()=>{if(!this.lastMoveEvent||!this.lastMoveEventInfo)return;this.hasPendingMove=!1,this.lastRawMoveEventInfo&&(this.lastMoveEventInfo=xl(this.lastRawMoveEventInfo,this.transformPagePoint));const t=Tl(this.lastMoveEventInfo,this.history),e=null!==this.startEvent,n=fl(t.offset,{x:0,y:0})>=this.distanceThreshold;if(!e&&!n)return;const{point:i}=t;this.history.push({...i,timestamp:U.now()});const{onStart:s,onMove:o}=this.handlers;e||(s?.(this.lastMoveEvent,t),this.startEvent=this.lastMoveEvent),o?.(this.lastMoveEvent,t)},this.handlePointerMove=(t,e)=>{this.handleScroll(window),this.lastMoveEvent=t,this.lastRawMoveEventInfo=e,this.lastMoveEventInfo=xl(e,this.transformPagePoint),this.hasPendingMove=!0,Kt.update(this.updatePoint,!0)},this.handlePointerUp=(t,e)=>{this.hasPendingMove&&this.updatePoint(),this.end();const{onEnd:n,onSessionEnd:i,resumeAnimation:s}=this.handlers;if(!this.dragSnapToOrigin&&this.startEvent||s?.(),!this.lastMoveEvent||!this.lastMoveEventInfo)return;const o=Tl("pointercancel"===t.type?this.lastMoveEventInfo:xl(e,this.transformPagePoint),this.history);this.startEvent&&n?.(t,o),i?.(t,o)},!Ja(t))return;this.dragSnapToOrigin=s,this.handlers=e,this.transformPagePoint=n,this.distanceThreshold=a?0:o,this.contextWindow=i||window;const l=Qa(t),c=xl(l,this.transformPagePoint),{point:h}=c;this.history=[{...h,timestamp:U.now()}];const{onSessionStart:d}=e;d&&d(t,Tl(c,this.history));const p={passive:!0,capture:!0};this.removeListeners=u(el(this.contextWindow,"pointermove",this.handlePointerMove,p),el(this.contextWindow,"pointerup",this.handlePointerUp,p),el(this.contextWindow,"pointercancel",this.handlePointerUp,p)),r&&this.startScrollTracking(r),a&&(this.handlePointerMove(t,l),this.updatePoint())}startScrollTracking(t){let e=t.parentElement;for(;e;){const t=getComputedStyle(e);(gl.has(t.overflowX)||gl.has(t.overflowY))&&this.scrollPositions.set(e,vl(e)),e=e.parentElement}this.scrollPositions.set(window,vl(window)),this.removeScrollListeners=u(ha(window,"scroll",this.onElementScroll,{capture:!0}),ha(window,"scroll",this.onWindowScroll,{}))}handleScroll(t){const e=this.scrollPositions.get(t);if(!e)return;const n=t===window,i=vl(t),s=i.x-e.x,o=i.y-e.y;0===s&&0===o||(n?this.lastMoveEventInfo&&(this.lastMoveEventInfo.point.x+=s,this.lastMoveEventInfo.point.y+=o):this.history.length>0&&(this.history[0].x-=s,this.history[0].y-=o),this.scrollPositions.set(t,i),Kt.update(this.updatePoint,!0))}updateHandlers(t){this.handlers=t}end(){this.removeListeners?.(),this.removeScrollListeners?.(),this.scrollPositions.clear(),Yt(this.updatePoint)}}const vl=t=>t===window?{x:window.scrollX,y:window.scrollY}:{x:t.scrollLeft,y:t.scrollTop};function xl(t,e){return e?{point:e(t.point)}:t}function wl(t,e){return{x:t.x-e.x,y:t.y-e.y}}function Tl({point:t},e){return{point:t,delta:wl(t,Sl(e)),offset:wl(t,bl(e)),velocity:Pl(e,.1)}}function bl(t){return t[0]}function Sl(t){return t[t.length-1]}function Pl(t,e){if(t.length<2)return{x:0,y:0};let n=t.length-1,i=null;const s=Sl(t);for(;n>=0&&(i=t[n],!(s.timestamp-i.timestamp>p(e)));)n--;if(!i)return{x:0,y:0};i===t[0]&&t.length>2&&s.timestamp-i.timestamp>2*p(e)&&(i=t[1]);const o=m(s.timestamp-i.timestamp);if(0===o)return{x:0,y:0};const r={x:(s.x-i.x)/o,y:(s.y-i.y)/o};return r.x===1/0&&(r.x=0),r.y===1/0&&(r.y=0),r}const Al=new Set(["BUTTON","INPUT","SELECT","TEXTAREA","A"]);function Ml(t){return Al.has(t.tagName)||!0===t.isContentEditable}const El=new Set(["INPUT","SELECT","TEXTAREA"]);function Vl(t){return El.has(t.tagName)||!0===t.isContentEditable}const kl={x:!1,y:!1};function Dl(){return kl.x||kl.y}function Cl(t){return"x"===t||"y"===t?kl[t]?null:(kl[t]=!0,()=>{kl[t]=!1}):kl.x||kl.y?null:(kl.x=kl.y=!0,()=>{kl.x=kl.y=!1})}function Rl(t,{min:e,max:n},i){return void 0!==e&&t<e?t=i?Vt(e,t,i.min):Math.max(t,e):void 0!==n&&t>n&&(t=i?Vt(n,t,i.max):Math.min(t,n)),t}function Ll(t,e,n){return{min:void 0!==e?t.min+e:void 0,max:void 0!==n?t.max+n-(t.max-t.min):void 0}}function jl(t,e){let n=e.min-t.min,i=e.max-t.max;return e.max-e.min<t.max-t.min&&([n,i]=[i,n]),{min:n,max:i}}const Bl=.35;function Ol(t,e,n){return{min:Il(t,e),max:Il(t,n)}}function Il(t,e){return"number"==typeof t?t:t[e]||0}function Fl(t){let e="";for(const n of t.path){n.scroll=void 0,n.updateScroll();const{scroll:i}=n;n!==t.root&&i&&(e+=i.offset.x+","+i.offset.y+",")}return e}const Wl=new WeakMap;class Nl{constructor(t,e=()=>t.getProps()){this.openDragLock=null,this.isDragging=!1,this.currentDirection=null,this.originPoint={x:0,y:0},this.constraints=!1,this.hasMutatedConstraints=!1,this.elastic={x:{min:0,max:0},y:{min:0,max:0}},this.latestPointerEvent=null,this.latestPanInfo=null,this.visualElement=t,this.readProps=e}start(t,e={}){if(!1===this.visualElement.presenceContext?.isPresent)return;const{dragSnapToOrigin:n}=this.getProps();this.panSession=new yl(t,{onSessionStart:t=>{e.snapToCursor&&this.snapToCursor(t),this.stopAnimation()},onStart:(t,e)=>{const{drag:n,dragConstraints:i,dragPropagation:s,onDragStart:o}=this.getProps();if(n&&!s&&(this.openDragLock?.(),this.openDragLock=Cl(n),!this.openDragLock))return;this.latestPointerEvent=t,this.latestPanInfo=e,this.isDragging=!0,this.currentDirection=null,this.resolveConstraints();const{projection:r}=this.visualElement;r&&(r.isAnimationBlocked=!0,r.target=void 0),Cr(t=>{let e=this.getAxisMotionValue(t).get()||0;if(X(e)&&(e=Ni(e,this.visualElement.current)||0),ct.test(e))e=parseFloat(e);else if(lt.test(e)){const n=r?.layout?.layoutBox[t];n&&(e=Ho(n)*(parseFloat(e)/100))}this.originPoint[t]=e}),this.point="function"==typeof i&&i(this),o&&Kt.update(()=>o(t,e),!1,!0),Zi(this.visualElement,"transform"),this.visualElement.animationState?.setActive("whileDrag",!0)},onMove:(t,e)=>{this.latestPointerEvent=t,this.latestPanInfo=e;const{dragPropagation:n,dragDirectionLock:i,onDirectionLock:s,onDrag:o}=this.getProps();if(!n&&!this.openDragLock)return;const{offset:r}=e;if(i&&null===this.currentDirection){if(this.currentDirection=function(t,e=10){let n=null;Math.abs(t.y)>e?n="y":Math.abs(t.x)>e&&(n="x");return n}(r),null===this.currentDirection)return;s&&s(this.currentDirection)}this.updateAxis("x",r),this.updateAxis("y",r),this.point&&this.point.move(),this.visualElement.render(),o&&Kt.update(()=>o(t,e),!1,!0)},onSessionEnd:(t,e)=>{this.latestPointerEvent=t,this.latestPanInfo=e,this.stop(t,e),this.latestPointerEvent=null,this.latestPanInfo=null},resumeAnimation:()=>{const{dragSnapToOrigin:t}=this.getProps();(t||this.constraints||this.point)&&this.startAnimation({x:0,y:0})}},{...e,transformPagePoint:this.visualElement.getTransformPagePoint(),dragSnapToOrigin:n,contextWindow:this.visualElement.current?.ownerDocument.defaultView,element:this.visualElement.current})}stop(t,e,n){const i=t||this.latestPointerEvent,s=e||this.latestPanInfo,o=this.isDragging;if(this.cancel(),!o||!s||!i)return;const{velocity:r}=s;this.startAnimation(r,n);const{onDragEnd:a}=this.getProps();a&&Kt.postRender(()=>a(i,s))}cancel(){this.isDragging=!1;const{projection:t,animationState:e}=this.visualElement;t&&(t.isAnimationBlocked=!1),this.endPanSession(),!this.getProps().dragPropagation&&this.openDragLock&&(this.openDragLock(),this.openDragLock=null),e?.setActive("whileDrag",!1)}endPanSession(){this.panSession?.end(),this.panSession=void 0}updateAxis(t,e){const{drag:n}=this.readProps();if(!e||!Kl(t,n,this.currentDirection))return;const i=this.getAxisMotionValue(t);let s=this.originPoint[t]+e[t];const o=this.constraints&&this.constraints[t];o&&(s=Rl(s,o,this.elastic[t])),this.point?this.point[t]=s:i.set(s)}resolveConstraints(){const{dragConstraints:t,dragElastic:e}=this.getProps(),{projection:n}=this.visualElement,i=n&&(n.layout||n.measure(!1)),s=this.constraints;Ul(t)?this.constraints&&this.scroll===Fl(n)||(this.constraints=this.resolveRefConstraints()):this.constraints=!(!t||!i||"object"!=typeof t)&&function(t,{top:e,left:n,bottom:i,right:s}){return{x:Ll(t.x,n,s),y:Ll(t.y,e,i)}}(i.layoutBox,t),this.elastic=function(t=Bl){return!1===t?t=0:!0===t&&(t=Bl),{x:Ol(t,"left","right"),y:Ol(t,"top","bottom")}}(e),s!==this.constraints&&!Ul(t)&&i&&this.constraints&&!this.hasMutatedConstraints&&Cr(t=>{!1!==this.constraints&&this.getAxisMotionValue(t)&&(this.constraints[t]=function(t,e){const n={};return void 0!==e.min&&(n.min=e.min-t.min),void 0!==e.max&&(n.max=e.max-t.min),n}(i.layoutBox[t],this.constraints[t]))})}resolveRefConstraints(){const{dragConstraints:t,onMeasureDragConstraints:e}=this.getProps();if(!Ul(t))return!1;const n=$l(t),{projection:i}=this.visualElement;if(!i||!i.layout)return!1;this.scroll=Fl(i);const s=wo(n,i.root,this.visualElement.getTransformPagePoint());let o=function(t,e){return{x:jl(t.x,e.x),y:jl(t.y,e.y)}}(i.layout.layoutBox,i.removeElementScroll(s));if(e){const t=e(Js(o));this.hasMutatedConstraints=!!t,t&&(o=Zs(t))}return o}startAnimation(t,e){const{drag:n,dragMomentum:i,dragElastic:s,dragTransition:o,dragSnapToOrigin:r,onDragTransitionEnd:a}=this.getProps(),l={bounceStiffness:s?200:1e6,bounceDamping:s?40:1e7,timeConstant:750,restDelta:1,restSpeed:10,...o},c=s=>!i||this.point&&r||!Kl(s,e||n,this.currentDirection)?0:t[s];if(this.point&&!r)return this.point.release({x:c("x"),y:c("y")},l).then(a);const u=this.constraints||{},h=Cr(t=>{if(!Kl(t,e||n,this.currentDirection))return;let i=u[t]||{};!0!==r&&r!==t||(i={min:0,max:0});const s={type:"inertia",velocity:c(t),...l,...i};return this.startAxisValueAnimation(t,s)});return Promise.all(h).then(a)}startAxisValueAnimation(t,e){const n=this.getAxisMotionValue(t);return Zi(this.visualElement,t),n.start(ji(t,n,0,e,this.visualElement,!1))}stopAnimation(){Cr(t=>this.getAxisMotionValue(t).stop())}getAxisMotionValue(t){const e=`_drag${t.toUpperCase()}`,n=this.readProps()[e];return n||this.visualElement.getValue(t,this.visualElement.latestValues[t]??0)}snapToCursor({clientX:t,clientY:e}){const{drag:n}=this.getProps(),i={x:t,y:e},s=this.visualElement.getTransformPagePoint()?.(i)||i,o=this.visualElement.measureViewportBox();Cr(t=>{if(!Kl(t,n,this.currentDirection))return;const e=this.getAxisMotionValue(t),{min:i,max:r}=o[t];e.set((e.get()||0)+s[t]-Vt(i,r,.5))})}scalePositionWithinConstraints(){if(!this.visualElement.current)return;const{drag:t,dragConstraints:e}=this.getProps(),{projection:n}=this.visualElement;if(!Ul(e)||!n||!this.constraints)return;this.stopAnimation();const s=this.constraints,o={x:0,y:0};Cr(t=>{const e=this.getAxisMotionValue(t).get();o[t]=function(t,e){let n=.5;const s=Ho(t),o=Ho(e);return o>s?n=h(e.min,e.max-s,t.min):s>o&&(n=h(t.min,t.max-o,e.min)),i(0,1,n)}({min:e,max:e},s[t])});const{transformTemplate:r}=this.visualElement.getProps();this.visualElement.current.style.transform=r?r({},""):"none",n.root?.updateScroll(),n.updateLayout(),this.constraints=!1,this.resolveConstraints(),Cr(e=>{const n=this.getAxisMotionValue(e);if(!Kl(e,t,null)||!n.get())return;const{min:i,max:s}=this.constraints[e];n.set(Vt(i,s,o[e]))}),this.visualElement.render()}addListeners(){if(!this.visualElement.current)return;Wl.set(this.visualElement,this);const t=this.visualElement.current,e=el(t,"pointerdown",e=>{const{drag:n,dragListener:i=!0}=this.getProps(),s=e.target,o=s!==t&&Vl(s);n&&i&&!o&&this.start(e)});let n;const i=()=>{const{dragConstraints:e}=this.getProps(),i=Ul(e)&&$l(e);i&&(this.constraints=this.resolveRefConstraints(),n||(n=function(t,e,n){const i=pl(t,zl(n)),s=pl(e,zl(n));return()=>{i(),s()}}(t,i,()=>this.scalePositionWithinConstraints())))},{projection:s}=this.visualElement,o=s.addEventListener("measure",i);s.layout||(s.root?.updateScroll(),s.updateLayout()),Kt.read(i);const r=ha(window,"resize",()=>this.scalePositionWithinConstraints()),a=s.addEventListener("didUpdate",({delta:t,hasLayoutChanged:e})=>{this.isDragging&&e&&(Cr(e=>{if(!Kl(e,this.getProps().drag,this.currentDirection))return;const n=this.getAxisMotionValue(e);this.originPoint[e]+=t[e].translate,n.set(n.get()+t[e].translate)}),this.visualElement.render())});return()=>{r(),e(),o(),a(),n?.()}}getProps(){const t=this.readProps(),{dragElastic:e=Bl,dragMomentum:n=!0}=t;return{...t,dragElastic:e,dragMomentum:n}}}function Ul(t){return!!t&&"object"==typeof t&&("current"in t||"nodeType"in t)}const $l=t=>"current"in t?t.current:t;function zl(t){let e=!0;return()=>{e?e=!1:t()}}function Kl(t,e,n){return!(!0!==e&&e!==t||null!==n&&n!==t)}const Yl=["user-select","-webkit-user-select","-webkit-touch-callout","touch-action"];function Xl(t,e){const n=Es(t),i=new AbortController;return[n,{passive:!0,...e,signal:i.signal},Ps(()=>i.abort())]}const Gl=(t,e)=>{const n=t.get();"string"==typeof n&&t.set(parseFloat(n)*(n.endsWith("%")?e/100:1))},ql=t=>"object"==typeof t?t:{},Hl=(t=Bl)=>{const e=t=>!0===t?Bl:+(t||0);return"object"==typeof t?{min:e(t.min),max:e(t.max)}:{min:e(t),max:e(t)}},_l=({pan:t,origin:e})=>!1!==t||!!e,Zl=(t,{min:e=-1/0,max:n=1/0})=>i(e,n,t),Jl=(t,e,n)=>{const i=Zl(t,ql(e)),s=n[t<i?"min":"max"];return s?i+(t-i)/s:t};function Ql(t,e,n,s){const o=new Map,r={x:0,y:0,l:0,a:0},a={...r},l={...r};let c,u,h,d,p=0,m=0,f=0,g=0,y=0,v=0,x=!1,w=0,T={},b=1,S=0,P=()=>{},A={};const M=()=>A=n()||A,E=()=>({point:{x:r.x,y:r.y},offset:{x:r.x-a.x,y:r.y-a.y},scale:Math.exp(r.l-a.l),rotate:r.a-a.a}),V=()=>{const n=t.getBoundingClientRect(),{left:i,top:s}=n,{scale:o,rotate:r,elastic:a}=M(),[l,c,u,d]=h=e(),x=Hl(a);!1!==o&&l.stop(),!1!==r&&c.stop(),b=Jl(l.get(),o,x),S=Jl(c.get(),r,x),f=t.offsetWidth??n.width,g=t.offsetHeight??n.height,_l(A)&&(u.stop(),d.stop(),Gl(u,f),Gl(d,g)),y=u.get(),v=d.get(),p=i+n.width/2-y,m=s+n.height/2-v},k=(t,e,n,i,s)=>{const{origin:o}=A;if("object"!=typeof o)return t;const r=n*Math.PI/180,a=(o.x-.5)*f*e,l=(o.y-.5)*g*e;return{x:p+i+Math.cos(r)*a-Math.sin(r)*l,y:m+s+Math.sin(r)*a+Math.cos(r)*l}},D=()=>Wl.get(fa.get(t)),C=()=>{const{scale:t,rotate:e,snapToOrigin:n,transition:i}=A,[s,o,a,l]=h,c=s.get(),u=o.get(),d=a.get(),f=l.get(),{snap:g}=ql(e);let y=Zl(c,ql(t)),v=Zl(g?Math.round((u+.2*o.getVelocity())/g)*g:u,ql(e));n&&(y=1,v=360*Math.round(u/360));const x=_l(A)&&!D()?.isDragging,w=k(r,c,u,d,f),T=p+d-w.x,b=m+f-w.y;if(!c||y===c&&v===u&&(!n||!x||!d&&!f))return;const S=le({keyframes:[0,1],stiffness:200,damping:40,...i}),M=U.now(),E=()=>{const{value:i,done:r}=S.next(U.now()-M);r&&P();const[h,p,m,g]=(t=>{const e=Vt(c,y,t),n=Vt(u,v,t),i=(n-u)*Math.PI/180,s=Math.cos(i)*e/c,o=Math.sin(i)*e/c;return[e,n,d+s*T-o*b-T,f+o*T+s*b-b]})(i);!1!==t&&s.set(h),!1!==e&&o.set(p),x&&!D()?.isDragging&&(a.set(n?Vt(d,0,i):m),l.set(n?Vt(f,0,i):g))};P=()=>Yt(E),Kt.update(E,!0)},R=()=>{if(!h||!x)return;x=!1;const{rotate:t,scale:e,pan:n,elastic:s}=M(),[o,a,c,d]=h,f=Hl(s),g=o.get(),w=D(),P=w?.isDragging;P||(y=c.get(),v=d.get());const V=k(l,g,a.get(),y,v);let C=0,R=1;const L=(t,e)=>{const n=ql(e),i=Zl(t,n);return f[t<i?"min":"max"]?[Rl(t,n,f),t]:[i,i]};if(!1!==e&&g){const[t,n]=L(i(1e-9,1e9,b*Math.exp(r.l-l.l)),e);b=n,R=t/g,o.set(t)}if(!1!==t){const[e,n]=L(S+r.a-l.a,t);S=n,C=e-a.get(),C&&a.set(e)}if(_l(A)){c.stop(),d.stop();const t=C*Math.PI/180,e=Math.cos(t)*R,i=Math.sin(t)*R,s=V.x-p-y,o=V.y-m-v,a=!1!==n?r.x-l.x:0,u=!1!==n?r.y-l.y:0;if(y+=s+a-(e*s-i*o),v+=o+u-(i*s+e*o),P){const t=w.panSession.history;t.splice(0,t.length-1),t[0].timestamp=-1/0,w.originPoint.x=y,w.originPoint.y=v}c.set(y),d.set(v)}Object.assign(l,r),T.onPinch?.(u,E())},L=()=>{if(!n())return B(u);R(),"wheel"===c&&U.now()-w>150&&B(u)},j=(e,i)=>{if(!n())return;P(),c=i,u=e,x=!1,h=void 0,T={},Object.assign(a,r),Object.assign(l,r),Kt.read(V),Kt.preRender(L,!0);const o=s(t,e,E());T="function"==typeof o?{onComplete:o}:o||{}},B=t=>{c&&(Yt(V),Yt(L),n()&&(R(),h&&C()),c=void 0,T.onComplete?.(t,E()))},O=t=>{u=t,x=!0},I=()=>{const[t,e]=o.values(),n=180*Math.atan2(e.y-t.y,e.x-t.x)/Math.PI-r.a;r.x=(t.x+e.x)/2,r.y=(t.y+e.y)/2,r.l=Math.log(Math.hypot(e.x-t.x,e.y-t.y)||1),r.a+=n-360*Math.round(n/360)},F=t=>o.set(t.pointerId,{x:t.clientX,y:t.clientY}),W=t=>{o.has(t.pointerId)&&(F(t),"pointer"===c&&(I(),O(t)))},N=t=>{o.delete(t.pointerId)&&("pointer"===c&&B(t),o.size||(K(),z()))},$=e=>{c||o.size>1||o.has(e.pointerId)||"mouse"===e.pointerType||(o.size||K(!0),F(e),2===o.size&&(I(),j(e,"pointer"),!c||d||Wl.get(fa.get(t))||(d=Cl(!0))))},z=()=>{const t=d;d=void 0,t&&Kt.postRender(t)},K=t=>{const e=t?"addEventListener":"removeEventListener";window[e]("pointerdown",$),window[e]("pointermove",W),window[e]("pointerup",N),window[e]("pointercancel",N)},Y=t=>{if(!(o.size||c&&"gesture"!==c)){const{scale:e,rotation:n,clientX:i,clientY:s}=t;r.x=i,r.y=s,r.l=Math.log(e),r.a=n,c?(O(t),"gestureend"===t.type&&B(t)):"gesturestart"===t.type&&j(t,"gesture")}c&&t.preventDefault()},X={pointerdown:$,wheel:t=>{!t.ctrlKey||c&&"wheel"!==c||(r.x=t.clientX,r.y=t.clientY,(c||(r.l=0,j(t,"wheel"),c))&&(t.preventDefault(),r.l-=i(-50,50,t.deltaY*(t.deltaMode?16:1))/100,w=U.now(),O(t)))},gesturestart:Y,gesturechange:Y,gestureend:Y};for(const e in X)t.addEventListener(e,X[e],{passive:!1});return()=>{for(const e in X)t.removeEventListener(e,X[e]);K(),B(u),P(),o.clear(),z()}}const tc=["scale","rotate","x","y"];const ec=(t,e)=>!!e&&(t===e||ec(t,e.parentElement)),nc=new WeakSet;function ic(t){return e=>{"Enter"===e.key&&t(e)}}function sc(t,e){t.dispatchEvent(new PointerEvent("pointer"+e,{isPrimary:!0,bubbles:!0}))}const oc=new WeakSet,rc=(t,e,n)=>Math.hypot(t.clientX-e.clientX,t.clientY-e.clientY)>n,ac=t=>t.preventDefault();function lc(t,e){const n=window.getComputedStyle(t);return vn(e)?n.getPropertyValue(e):n[e]}const cc={reducedMotion:"(prefers-reduced-motion: reduce)",motion:"(prefers-reduced-motion: no-preference)",dark:"(prefers-color-scheme: dark)",light:"(prefers-color-scheme: light)",hover:"(hover: hover) and (pointer: fine)",touch:"(pointer: coarse)",portrait:"(orientation: portrait)",landscape:"(orientation: landscape)"};function uc(t){return t.includes("(")?t:t.replace(/([<>!]=?)\s+/g,"$1").trim().split(/\s+/).map(t=>{const e="!"===t[0];e&&(t=t.slice(1));const n=/^([<>]=?)([\d.]+)([a-z]*)$/.exec(t),i=n?`(width ${n[1]} ${n[2]}${n[3]||"px"})`:cc[t]||t;return e?`(not (${i}))`:i}).join(" and ")}const hc=["nodes","calculatedTargetDeltas","calculatedProjections"];function dc(...t){const e=!Array.isArray(t[0]),n=e?0:-1,i=t[0+n],s=ue(t[1+n],t[2+n],t[3+n]);return e?s(i):s}const pc=new Set,mc=({timestamp:t})=>{pc.forEach(e=>e.tick(t))};class fc extends Se{constructor(t){super(),this.state="idle",this.startTime=0,this.currentTime=0,this.started=!1,this.hasNextTarget=!1,this.nextTarget=0,this.stop=()=>{"idle"!==this.state&&(this.teardown(),this.options.onStop?.())},this.options=t,this.factory=t.type,this.generator=this.factory(t);const{driver:e}=t;e&&(this.driver=e(t=>this.tick(t))),this.startTime=this.now(),this.state="running",this.driver?this.driver.start():(pc.size||Kt.update(mc,!0),pc.add(this))}setTarget(t,e){this.nextTarget=t,this.nextVelocity=e,this.hasNextTarget=!0}retarget(t,e){const{options:n,generator:i}=this;n.keyframes=t,n.velocity=e,this.startTime=this.now(),this.currentTime=0,i.retarget?i.retarget(t,e):this.generator=this.factory(n)}tick(t){const{options:e,hasNextTarget:n}=this,{delay:i=0,onUpdate:s,onPlay:o}=e;this.started||(this.startTime=we(this.startTime,t));const r=Math.round(t-this.startTime)-i,a=this.currentTime=Math.max(0,r),l=this.generator.next(a),c=r<0?e.keyframes[0]:l.value;if(n){this.hasNextTarget=!1;const{keyframes:t}=e;t[0]=c,t[1]=this.nextTarget,this.retarget(t,this.nextVelocity??this.getGeneratorVelocity())}!n&&this.started||(this.started=!0,o?.()),"running"===this.state&&(s?.(c),l.done&&r>=0&&!n&&!this.hasNextTarget&&"running"===this.state&&(this.notifyFinished(),this.teardown(),this.state="finished",e.onComplete?.()))}getGeneratorVelocity(){return ge(this.generator,this.currentTime,this.options.velocity)}now(){return this.driver?this.driver.now():U.now()}teardown(){this.state="idle",this.driver?this.driver.stop():(pc.delete(this),pc.size||Yt(mc))}}function gc(t,e,n){const i=t.get();let s,o=null;const r="string"==typeof i?i.replace(/[\d.-]/g,""):void 0,a=t=>s(r?t+r:t),l=()=>t.events.animationStart?.notify(),c=()=>{o&&(o.stop(),o=null),t.animation=void 0};if(t.attach((e,i)=>{s=i;const r=Fo(e);if("running"===o?.state)return void o.setTarget(r,n.velocity);const u=Fo(t.get()),h=o?o.getGeneratorVelocity():t.getVelocity();if(c(),u===r)return;const d={keyframes:[u,r],velocity:h,restDelta:.001,restSpeed:.01,...n,onUpdate:a},p=o=new fc({...d,onPlay:l});t.animation=p,p.then(()=>{o===p&&(o=null,t.animation=void 0,t.events.animationComplete?.notify())})},c),Hi(e)){let i=!0===n.skipInitialAnimation;const s=e=>{i?(i=!1,t.jump(yc(e,r),!1)):t.set(yc(e,r))},o=e.on("change",s),a=e.get();Fo(a)-Fo(t.get())&&s(a);const l=t.on("destroy",o);return()=>{o(),l(),c()}}return c}function yc(t,e){return e?t+e:t}function vc(t,e,n={}){const i={type:"spring",...n};return xe(i),i.type=i.type||fe,gc(t,e,i)}function xc(t){const e=[];Si.current=e;const n=t();Si.current=void 0;const i=Ai(n);return function(t,e,n){const i=()=>e.set(n()),s=()=>Kt.preRender(i,!1,!0),o=t.map(t=>t.on("change",s));e.on("destroy",()=>{o.forEach(t=>t()),Yt(i)})}(e,i,t),i}function wc(t,e,n){return gc(t,e,{...n,type:le})}const Tc=[...rs,mt,Pt];let bc=0;const Sc=()=>"motion-view-"+bc++;function Pc(t,e,n){e&&(t.style?.setProperty("view-transition-class",e),n.push(t))}function Ac(t,e,n,i,s){if(n&&(t.style?.setProperty("view-transition-group",n),i.push(t),"none"!==n&&s)){const n=getComputedStyle(t);"visible"===n.overflowX&&"visible"===n.overflowY||s.add(e)}}function Mc(t,e,n,i,s,o=[],r,a=[],l){const c=Es(t);if(i)return c.map((t,c)=>{const u=e.get(t);if(u)return u;const h=i[c]??Sc();return t.style?.setProperty("view-transition-name",h),n.push(t),e.set(t,h),Pc(t,s,o),Ac(t,h,r,a,l),h});const u=c.map(t=>e.has(t)?void 0:getComputedStyle(t).getPropertyValue("view-transition-name"));return c.map((t,i)=>{const c=e.get(t);if(c)return c;const h=u[i];let d;return h&&"none"!==h&&"auto"!==h&&"match-element"!==h&&!(t=>t.startsWith("motion-view-"))(h)?d=h:(d=Sc(),t.style?.setProperty("view-transition-name",d),n.push(t)),e.set(t,d),Pc(t,s,o),Ac(t,d,r,a,l),d})}function Ec(t){return"layout"===t?"group":"enter"===t||"new"===t?"new":"old"}let Vc={},kc=null;const Dc=(t,e)=>{Vc[t]=e},Cc=()=>{kc||(kc=document.createElement("style"),kc.id="motion-view");let t="";for(const e in Vc){const n=Vc[e];t+=`${e} {\n`;for(const[e,i]of Object.entries(n))t+=`  ${e}: ${i};\n`;t+="}\n"}kc.textContent=t,document.head.appendChild(kc),Vc={}},Rc=()=>{kc&&kc.parentElement&&kc.parentElement.removeChild(kc)};function Lc(t){const e=t.match(/::view-transition-(old|new|group-children|group|image-pair)\((.*?)\)/);return e?{layer:e[2],type:e[1]}:null}function jc(){return document.getAnimations().filter(t=>{const{effect:e}=t;return!!e&&e.target===document.documentElement&&e.pseudoElement?.startsWith("::view-transition")})}const Bc=["layout","enter","exit","new","old"],Oc=t=>t.split(" ").every(t=>0===parseFloat(t)),Ic={group:["layout"],new:["new","enter"],old:["old","exit"]},Fc={new:{opacity:0,scale:.85},old:{opacity:1,scale:1}};function Wc(t){const{update:e,targets:n,resolveDefs:i,cropOverride:s,pairs:o,classNames:r,flatGroups:a,options:l}=t;if(!document.startViewTransition)return(async()=>(await e(),new fi([])))();const c=new Map,u=[],h=[],d=[],m=new Set,f=new Map,g=new Set,v=new Map,x=new Map,w=new Map,T=new Map,b=t=>{n.forEach((e,n)=>{const l=r.get(n),p="root"!==n&&i.has(n)?a.has(n)?"none":"contain":void 0;let g;if("root"!==n&&i.has(n))if(o.has(n))if("old"===t)T.set(n,Es(n)),g=Mc(n,c,u,void 0,l,h,p,d,m),w.set(n,g);else{for(const t of T.get(n)??[])t.style?.removeProperty("view-transition-name"),c.delete(t);g=Mc(o.get(n),c,u,w.get(n),l,h,p,d,m)}else g=Mc(n,c,u,void 0,l,h,p,d,m);else g=[n];const y=s.get(n);g.forEach((n,i)=>{const s=f.get(n);f.set(n,s&&s!==e?{...s,...e}:e),void 0!==y&&v.set(n,y);const o=x.get(n)??{};o[t]=[i,g.length],x.set(n,o)})})},S=(t,e)=>{const n=x.get(t);return("old"===e?n?.old:"new"===e?n?.new:n?.new??n?.old)??[-1,1]},P=(t,e,n,i,s)=>{const o=Nc(Ei(l,n),Ei(function(t,e){for(const n of Ic[e]??[]){const e=t?.[n]?.options;if(e)return e}}(t,e)??{},n));return"function"==typeof o.delay&&(o.delay=o.delay(i,s)),o},A=t=>{const[e,n]=S(t,"group"),i=P(f.get(t),"group","layout",-1===e?0:e,n);i.duration&&(i.duration=p(i.duration));const{delay:s=0,duration:o,ease:r}=Dn(i);return{delay:p(s),duration:o,ease:r}},M=new Map,E=t=>c.forEach((e,n)=>{const i=n,s=i.getBoundingClientRect?.();if(s&&s.height){const n=getComputedStyle(i),o={};for(const t of hs)o[t]=n[t];const r=M.get(e)??{};r[t]={width:s.width,height:s.height,radii:o},M.set(e,r)}}),V=t=>{const e=M.get(t);return!!(e?.old&&e?.new&&e.old.height&&e.new.height)&&Math.abs(e.old.width/e.old.height-e.new.width/e.new.height)>.2},k=()=>{(function(t,e){return e.has(t)&&Object.keys(e.get(t)).length>0})("root",n)||Dc(":root",{"view-transition-name":"none"}),Dc("::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*)",{"animation-timing-function":"linear !important"}),g.forEach(t=>{Dc(`::view-transition-group(${t})`,{overflow:"clip"}),Dc(`::view-transition-old(${t}), ::view-transition-new(${t})`,{width:"100%",height:"100%","object-fit":"cover"})}),m.forEach(t=>{Dc(`::view-transition-group-children(${t})`,{overflow:"clip"})}),Cc()},D=()=>{!function(t,e=[],n=[]){for(const e of t)e.style?.removeProperty("view-transition-name");for(const t of e)t.style?.removeProperty("view-transition-class");for(const t of n)t.style?.removeProperty("view-transition-group")}(u,h,d),Rc()},C=async()=>{await e(),b("new"),E("new"),(()=>{g.clear();for(const t of x.keys())"root"!==t&&(v.get(t)??V(t))&&g.add(t)})(),k()};let R;try{b("old"),E("old"),k(),R=document.startViewTransition(C)}catch(t){return D(),Promise.reject(t)}return R.finished.finally(D),new Promise((t,e)=>{R.ready.then(()=>{const e=jc(),n=[],i=new Set,s=new Set;f.forEach((t,e)=>{const o=x.get(e),r=!!o?.new&&!o?.old,a=!!o?.old&&!o?.new;for(const o of Bc){if(!t[o])continue;if("enter"===o&&!r)continue;if("exit"===o&&!a)continue;const c=Ec(o),[u,h]=S(e,c);if(-1===u)continue;const{keyframes:d,options:m}=t[o];for(let[f,g]of Object.entries(d)){if(null==g)continue;if("x"===f||"y"===f){y(!1,`animateView() animates view-transition layers with CSS properties; the "${f}" shorthand has no effect - use transform, e.g. { transform: "translateX(40px)" }.`);continue}if("new"===o&&r&&null!=t.enter?.keyframes[f])continue;if("old"===o&&a&&null!=t.exit?.keyframes[f])continue;const d=Nc(Ei(l,f),Ei(m,f));if(!Array.isArray(g)){const e="enter"===o?t.exit?.keyframes[f]:void 0,n="opacity"===f||("new"===c?r:a),i=null!=e?Array.isArray(e)?e[e.length-1]:e:n?Fc[c]?.[f]:void 0;void 0!==i&&(g=[i,g])}"function"==typeof d.delay&&(d.delay=d.delay(u,h)),d.duration&&(d.duration=p(d.duration)),d.delay&&(d.delay=p(d.delay)),n.push(new Cn({...d,element:document.documentElement,name:f,pseudoElement:`::view-transition-${c}(${e})`,keyframes:g})),i.add(`${e}:${c}`),"opacity"===f&&s.add(`${e}:${c}`)}}});for(const t of e){if("finished"===t.playState)continue;const{effect:e}=t;if(!(e&&e instanceof KeyframeEffect))continue;const{pseudoElement:o}=e;if(!o)continue;const r=Lc(o);if(!r)continue;const a=f.get(r.layer);if(i.has(`${r.layer}:${r.type}`)){s.has(`${r.layer}:new`)&&s.has(`${r.layer}:old`)&&e.getKeyframes().some(t=>t.mixBlendMode)?n.push(new vi(t)):t.cancel();continue}const l="old"===r.type?"new":"new"===r.type?"old":void 0;if(l&&i.has(`${r.layer}:${l}`)&&!s.has(`${r.layer}:${l}`)){t.cancel();continue}const c=x.get(r.layer),u=!("old"!==r.type&&"new"!==r.type||!c?.old||!c?.new);let h;if(r.type.startsWith("group")){const{delay:t,duration:e,ease:n}=A(r.layer);h={delay:t,duration:e,easing:En(n,e)}}else{const t=u?"group":r.type,[e,n]=S(r.layer,t);let i=P(a,t,"group"===t?"layout":"",-1===e?0:e,n);const s=i.visualDuration;i.duration&&(i.duration=p(i.duration)),i=Dn(i),h={delay:p(i.delay??0),duration:u&&void 0!==s?p(s):i.duration,easing:u?"linear":En(i.ease,i.duration)}}e.updateTiming(h),n.push(new vi(t))}M.forEach((t,e)=>{if(!g.has(e))return;const{delay:i,duration:s,ease:o}=A(e);for(const r of hs){const a=t.old?.radii[r]||t.new?.radii[r]||"0px",l=t.new?.radii[r]||t.old?.radii[r]||"0px";Oc(a)&&Oc(l)||n.push(new Cn({element:document.documentElement,name:r,pseudoElement:`::view-transition-group(${e})`,keyframes:[a,l],delay:i,duration:s,ease:o}))}}),t(new fi(n))}).catch(()=>R.updateCallbackDone.then(()=>t(new fi([])),e))})}function Nc(t,e){const n={...t,...e};return void 0!==e.duration&&(void 0===e.visualDuration&&delete n.visualDuration,void 0===e.type&&delete n.type),n}let Uc=[],$c=null;function zc(){$c=null;const[t]=Uc;var e;t&&(n(Uc,e=t),$c=e,Wc(e).then(t=>(e.notifyReady(t),t.finished)).catch(t=>e.notifyReject(t)).finally(zc))}function Kc(){for(let t=Uc.length-1;t>=0;t--){const e=Uc[t],{interrupt:n}=e.options;if("immediate"===n){const n=Uc.slice(0,t+1).map(t=>t.update),i=Uc.slice(t+1);e.update=()=>{n.forEach(t=>t())},Uc=[e,...i];break}}$c&&"immediate"!==Uc[0]?.options.interrupt||zc()}class Yc{constructor(t,e={}){var n;this.currentSubject="root",this.targets=new Map,this.resolveDefs=new Set,this.cropOverride=new Map,this.pairs=new Map,this.classNames=new Map,this.flatGroups=new Set,this.notifyReady=c,this.notifyReject=c,this.readyPromise=new Promise((t,e)=>{this.notifyReady=t,this.notifyReject=e}),this.update=t,this.options={interrupt:"wait",...e},this.readyPromise.catch(c),n=this,Uc.push(n),ko.render(Kc)}add(t,e){return this.currentSubject=t,this.resolveDefs.add(t),void 0!==e&&this.pairs.set(t,e),this.targets.has(t)||this.targets.set(t,{}),this}crop(t=!0){return this.cropOverride.set(this.currentSubject,t),this}group(t=!0){return t?this.flatGroups.delete(this.currentSubject):this.flatGroups.add(this.currentSubject),this}class(t){return this.classNames.set(this.currentSubject,t),this}layout(t={}){return this.updateTarget("layout",{},t),this}enter(t,e){return this.updateTarget("enter",t,e),this}exit(t,e){return this.updateTarget("exit",t,e),this}new(t,e){return this.updateTarget("new",t,e),this}old(t,e){return this.updateTarget("old",t,e),this}updateTarget(t,e,n={}){const{currentSubject:i,targets:s}=this;s.has(i)||s.set(i,{});s.get(i)[t]={keyframes:e,options:n}}then(t,e){return this.readyPromise.then(t,e)}}const Xc=new Set(["baseFrequency","diffuseConstant","kernelMatrix","kernelUnitLength","keySplines","keyTimes","limitingConeAngle","markerHeight","markerWidth","numOctaves","targetX","targetY","surfaceScale","specularConstant","specularExponent","stdDeviation","tableValues","viewBox","gradientTransform","pathLength","startOffset","textLength","lengthAdjust"]),Gc=t=>"string"==typeof t&&"svg"===t.toLowerCase();function qc(t,e,n,i){Ca(t,e,void 0,i);for(const n in e.attrs)t.setAttribute(Xc.has(n)?n:Is(n),e.attrs[n])}function Hc(t,e,n){const i=La(t,e,n);for(const n in t)if("children"!==n&&(Hi(t[n])||Hi(e[n]))){i[-1!==Qe.indexOf(n)?"attr"+n.charAt(0).toUpperCase()+n.substring(1):n]=t[n]}return i}function _c(t,e){if(!Array.isArray(e))return!1;const n=e.length;if(n!==t.length)return!1;for(let i=0;i<n;i++)if(e[i]!==t[i])return!1;return!0}const Zc=[...va].reverse(),Jc=t=>!0===t?.out?t:t?.out;function Qc(t,e){return"string"==typeof e?e!==t:!!Array.isArray(e)&&!_c(e,t)}function tu(){const t={};for(const e of va)t[e]={isActive:"animate"===e,protectedKeys:{},needsAnimating:{},prevResolvedValues:{},out:{}};return t}const eu=xa.length;const nu=t=>!t.isLayoutDirty&&t.willUpdate(!1);const iu=Kt,su=$t.reduce((t,e)=>(t[e]=t=>Yt(t),t),{});function ou(t){return"object"==typeof t&&!Array.isArray(t)}function ru(t,e,n,i){return null==t?[]:"string"==typeof t&&ou(e)?Es(t,n,i):t instanceof NodeList?Array.from(t):Array.isArray(t)?t.filter(t=>null!=t):[t]}function au(t,e,n){return t*(e+1)+n*e}function lu(t,e){if(e.has(t))return e.get(t);const[,n,i]=t.match(/^(.+?)([+-][\d.]+)$/)||[];return e.has(n)?Math.max(0,e.get(n)+parseFloat(i)):void 0}function cu(t,e,i,s,o,r){!function(t,e,i){for(let s=0;s<t.length;s++){const o=t[s];o.at>e&&o.at<i&&(n(t,o),s--)}}(t,o,r);for(let n=0;n<e.length;n++)t.push({value:e[n],at:Vt(o,r,s[n]),easing:j(i,n)})}function uu(t,e,n=0){const i=e+1+e*n;for(let e=0;e<t.length;e++)t[e]=t[e]/i}function hu(t,e){return t.at===e.at?null===t.value?1:null===e.value?-1:0:t.at-e.at}function du(t,{defaultTransition:e={},...n}={},i,s,o){const r=e.duration||.3,a=new Map,l=new Map,c={},u=new Map;let d=0,m=0,f=0;const g=(t,n)=>{let o=n;const a=t=>"number"==typeof t?n+t:function(t,e,n,i){return"number"==typeof e?e:e.startsWith("-")||e.startsWith("+")?Math.max(0,t+parseFloat(e)):"<"===e?n:e.startsWith("<")?Math.max(0,n+parseFloat(e.slice(1))):lu(e,i)??t}(m,t,d,u);for(let n=0;n<t.length;n++){const h=t[n];if("string"==typeof h){u.set(h,m);continue}if(!Array.isArray(h)){const t=void 0===h.at?m:a(h.at);"sequence"in h?(d=m=t,m=g(h.sequence,t),d=t,o=Math.max(o,m)):u.set(h.name,t);continue}let[y,v,x={}]=h;void 0!==x.at&&(m=a(x.at));let w=0;const T=(t,n,i,o=0,a=0)=>{const l=fu(t),{delay:c=0,times:u=de(l),type:h=e.type||"keyframes",repeat:d,repeatType:g,repeatDelay:y=0,...v}=n;let{ease:x=e.ease||"easeOut",duration:T}=n;i.mixer||(i.mixer=n.mixer);const S="function"==typeof c?c(o,a):c,P=l.length,A=kn(h)?h:s?.[h||"keyframes"];if(P<=2&&A){let t=100;if(2===P&&vu(l)){const e=l[1]-l[0];t=Math.abs(e)}const n={...e,...v};void 0!==T&&(n.duration=p(T));const i=Zt(n,t,A);x=i.ease,T=i.duration}T??(T=r);const M=m+S;1===u.length&&0===u[0]&&(u[1]=1);const E=u.length-l.length;if(E>0&&he(u,E),1===l.length&&l.unshift(null),d&&d<20){const t=T>0?y/T:0;T=au(T,d,y);const e=[...l],n=[...u];x=Array.isArray(x)?[...x]:[x];const i=[...x],s="reverse"===g||"mirror"===g;let o=e,r=i;s&&(o=[...e].reverse(),"reverse"===g&&(r=[...i].reverse().map(t=>"function"==typeof t?b(t):t)));for(let a=0;a<d;a++){const c=s&&a%2==0,h=c?o:e,d=c?r:i,p=(a+1)*(1+t);t>0&&(l.push(l[l.length-1]),u.push(p),x.push("linear")),l.push(...h);for(let t=0;t<h.length;t++)u.push(n[t]+p),x.push(0===t?"linear":j(d,t-1))}uu(u,d,t)}const V=M+T;cu(i,l,x,u,M,V),w=Math.max(S+T,w),f=Math.max(V,f)};if(Hi(y)){T(v,x,mu("default",pu(y,l)))}else{const t=ru(y,v,i,c),e=t.length;for(let n=0;n<e;n++){const i=pu(t[n],l);for(const t in v)T(v[t],gu(x,t),mu(t,i),n,e)}}d=m,m+=w,o=Math.max(o,m)}return o};g(t,0),o&&(o.duration=f,o.labels=u);const{type:y,...v}=e;return l.forEach((t,i)=>{for(const s in t){const o=t[s];o.sort(hu);const r=[],l=[],c=[];for(let t=0;t<o.length;t++){const{at:e,value:n,easing:i}=o[t];r.push(n),l.push(h(0,f,e)),c.push(i||"easeOut")}0!==l[0]&&(l.unshift(0),r.unshift(r[0]),c.unshift("easeInOut")),1!==l[l.length-1]&&(l.push(1),r.push(null)),a.has(i)||a.set(i,{keyframes:{},transition:{}});const u=a.get(i);u.keyframes[s]=r,u.transition[s]={...v,duration:f,ease:c,times:l,mixer:o.mixer||e.mixer,...n}}}),a}function pu(t,e){return!e.has(t)&&e.set(t,{}),e.get(t)}function mu(t,e){return e[t]||(e[t]=[]),e[t]}function fu(t){return Array.isArray(t)?t:[t]}function gu(t,e){return t&&t[e]?{...t,...t[e]}:{...t}}const yu=t=>"number"==typeof t,vu=t=>t.every(yu);function xu(t,e,n,i){const s=[];if(function(t,e){return Hi(t)||"number"==typeof t||"string"==typeof t&&!ou(e)}(t,e))s.push(Co(t,ou(e)&&e.default||e,n&&n.default||n));else{if(null==t)return s;const o=ru(t,e,i),r=o.length;for(let t=0;t<r;t++){const i=o[t],a={...n};"delay"in a&&"function"==typeof a.delay&&(a.delay=a.delay(t,r)),i instanceof Element?s.push(...Ao(i,e,a,fa.get(i))):s.push(...ws(vs(i)??Vo,i,e,a))}}return s}let wu=0;function Tu({repeat:t=0,repeatDelay:e=0,repeatType:n="loop",delay:i=0},s,o,r){const a=s+e,l=void 0===r;if(l){const e=Math.max(0,o-i);r=a&&e>0?Math.min(t,Math.ceil(e/a-1e-9)-1):0,o=Math.min(e-r*a,s)}return"loop"!==n&&r%2&&(o=s-o),[r,l?o:i+r*a+o]}const bu=(t,e)=>void 0===e?t:{name:t,at:e};function Su(t){t.pause(),t.time=0,t.stop()}class Pu{constructor(t=[],e={},n){this.options=e,this.entries=[],this.repeatIndex=0,this.prevTime=0,this.markers=[],this.labels=new Map,this.totalDuration=0,this.isDirty=!1,this.isDone=!1,this.isRebuilding=!1,this.playbackSpeed=1,this.motionScope=Ss.current,this.isKilled=!1,this.isWrapped=!1,this.stop=()=>{this.flush(),this.group?.stop()},this.isPaused=!1===e.autoplay,this.newFinished(),t.forEach(t=>this.add(t)),n?(this.isDirty=!1,this.isWrapped=!0,this.group=new yi(n),this.watch()):(this.invalidate(),this.flush())}add(t,e){return t instanceof Pu&&t.adopt(this),this.push({item:t,at:e})}call(t,e){return this.push({item:t,at:e,marker:{name:"_m"+wu++,time:0,callback:t}})}addPause(t,e){return this.push({item:e||{},at:t,marker:{name:"_m"+wu++,time:0,callback:e,pause:!0}})}move(t,e){return this.entries.forEach(n=>{n.item===t&&(n.at=e)}),this.invalidate()}remove(t){return t instanceof Pu&&(t.parent=void 0),this.entries=this.entries.filter(e=>e.item!==t),this.invalidate()}clear(){return this.entries=[],this.invalidate()}getLabelTime(t){return this.flush(),this.labels.get(t)}seek(t){return this.time=this.resolve(t),this}playTo(t){const e=this.resolve(t),n=this.iterationDuration,i=this.time,[s]=Tu(this.options,n,i),o=Tu(this.options,n,e,s)[1],r=Math.abs(this.speed);return this.speed=o<i?-r:r,this.stopAt=e,this.clock||this.invalidate(),this.play(),this}reverse(){return this.speed=-this.speed,this.play(),this}get progress(){return this.duration?this.time/this.duration:0}set progress(t){this.time=t*this.duration}get time(){return this.active()?.time??0}set time(t){this.flush(),this.prevTime=t,this.group&&(this.group.time=t),this.repeatIndex=this.currentRepeat()}get speed(){return this.playbackSpeed}set speed(t){this.playbackSpeed=t,this.group&&(this.group.speed=t)}get duration(){return this.flush(),this.isWrapped?this.group.duration:this.totalDuration}get iterationDuration(){return this.flush(),this.isWrapped?this.group.iterationDuration:this.totalDuration}get state(){return this.active()?.state??"idle"}get startTime(){return this.active()?.startTime??null}play(){this.flush(),this.isPaused=!1,this.group?.play(),this.isDone&&(this.newFinished(),this.watch())}pause(){this.flush(),this.isPaused=!0,this.group?.pause()}cancel(){this.flush(),this.group?.cancel()}complete(){this.flush(),this.group?.complete()}attachTimeline(t){return this.flush(),this.scrollTimeline=t,this.detachScroll=this.group?.attachTimeline(t),()=>{this.scrollTimeline=void 0,this.detachScroll?.()}}then(t,e){return this.finished.then(t,e)}active(){return this.flush(),this.group?.animations.length?this.group:void 0}push(t){return this.entries.push(t),this.invalidate()}invalidate(){return this.parent?this.parent.invalidate():this.isDirty||(this.isDirty=!0,queueMicrotask(()=>this.flush())),this}flush(){this.isDirty&&!this.parent&&!this.isKilled&&this.build()}adopt(t){this.group&&(Su(this.group),this.group=void 0),this.isDirty=!1,this.parent=t}build(){const t=this.isWrapped?this.group.iterationDuration:this.totalDuration;this.isDirty=!1,this.isWrapped=!1;const e=this.group;let n=0;e&&(this.isRebuilding=!0,this.scrollTimeline?(this.detachScroll?.(),e.cancel()):(n=e.animations.length?e.time:0,Su(e)),this.isRebuilding=!1);const{defaultTransition:i,onComplete:s,onUpdate:o,onRepeat:r,onReverseComplete:a,autoplay:l,scope:c,...u}=this.options,h={};void 0!==c?.reduceMotion&&(h.reduceMotion=c.reduceMotion),void 0!==c?.skipAnimations&&(h.skipAnimations=c.skipAnimations),Object.assign(h,u);const d=new Map,p={},m=Ss.current;let f;Ss.current=this.motionScope;try{f=function(t,e,n,i){const s=[],o=du(t.map(t=>{if(Array.isArray(t)&&"function"==typeof t[0]){const e=t[0],n=Ai(0);return n.on("change",e),1===t.length?[n,[0,1]]:2===t.length?[n,[0,1],t[1]]:[n,t[1],t[2]]}return t}),e,n,{spring:le},i),r=e?.reduceMotion??e?.defaultTransition?.reduceMotion;return o.forEach(({keyframes:t,transition:e},n)=>{s.push(...xu(n,t,{...e,reduceMotion:r}))}),s}(this.toSequence(d),{defaultTransition:i,...h},c,p)}finally{Ss.current=m}const g=p.labels;let y=h.duration??p.duration;const v=p.duration?y/p.duration:1;if(g.forEach((t,e)=>g.set(e,t*v)),this.markers=[],d.forEach((t,e)=>{t.time=g.get(e),g.delete(e),y=Math.max(y,t.time),this.markers.push(t)}),this.markers.sort((t,e)=>t.time-e.time),this.labels=g,this.totalDuration=y,this.clock=this.clockAnimation=void 0,this.markers.length||void 0!==this.stopAt||o||r){const t=this.clock=Ai(0);t.on("change",e=>t===this.clock&&this.onClock(e)),f.unshift(this.clockAnimation=Co(t,[0,y],{...h,duration:y,ease:"linear"}))}const x=this.group=new yi(f),{delay:w=0,repeat:T=0,repeatDelay:b=0}=this.options,[S,P]=Tu(this.options,t,n);n>w&&(n=Tu(this.options,y,Math.min(P,y),S)[1]),this.isDone&&n<w+(T+1)*(y+b)-b&&this.newFinished(),this.scrollTimeline?this.detachScroll=x.attachTimeline(this.scrollTimeline):(x.speed=this.playbackSpeed,this.isPaused&&x.pause(),n&&(x.time=n)),this.repeatIndex=this.currentRepeat(),this.prevTime=n||-1,this.watch()}toSequence(t){return this.entries.map(({item:e,at:n,marker:i})=>i?(t.set(i.name,i),bu(i.name,n)):e instanceof Pu?{sequence:e.toSequence(t),at:n}:"string"==typeof e?bu(e,n):void 0===n?e:Array.isArray(e)?function(t,e){const n=[...t],i="function"==typeof n[0]?Math.max(1,n.length-1):2;return n[i]={...n[i],at:e},n}(e,n):{...e,at:n})}resolve(t){return this.flush(),"number"==typeof t?t:lu(t,this.labels)??this.time}currentRepeat(){return Tu(this.options,this.totalDuration,this.clockAnimation?.time??0)[0]}onClock(t){let e=this.prevTime;if(this.prevTime=t,this.isRebuilding)return;const{onUpdate:n,onRepeat:i,repeatType:s="loop"}=this.options;n?.(t);const o=this.currentRepeat(),r=o>this.repeatIndex?1:-1;for(;o!==this.repeatIndex;){const t=this.speed>0==("loop"===s||!(this.repeatIndex%2)),n=t?this.totalDuration:0;if(this.cross(e,n))return;this.repeatIndex+=r,i?.(),e="loop"===s?t?-1:1/0:n}this.cross(e,t)}cross(t,e){if(t===e)return;const n=e>t,i=i=>n?i>t&&i<=e:i<t&&i>=e,s=n?this.markers:[...this.markers].reverse();for(const t of s)if(i(t.time)&&(t.callback?.(n?1:-1),t.pause))return this.pauseAt(t.time);return void 0!==this.stopAt&&i(this.stopAt)?(this.pauseAt(this.stopAt),this.stopAt=void 0,!0):void 0}pauseAt(t){return this.pause(),this.time=Tu(this.options,this.totalDuration,t,this.repeatIndex)[1],!0}watch(){const t=this.group;t.finished.then(()=>{if(t!==this.group||this.isDone)return;this.isDone=!0;const{onComplete:e,onReverseComplete:n}=this.options,i=this.speed<0&&n||e,s=this.resolveFinished;i?.(),s()})}newFinished(){this.isDone=!1,this.finished=new Promise(t=>{this.resolveFinished=t});const{scope:t}=this.options,e=this.motionScope?.add(()=>{this.isKilled=!0,this.stop()});t?.animations.push(this),this.finished.then(()=>{e?.(),t&&n(t.animations,this)})}}function Au(t={}){const{scope:e,reduceMotion:n,skipAnimations:i}=t;return function(t,s,o){const r=Ss.current?.transition,a={};let l;if(void 0!==n&&(a.reduceMotion=n),void 0!==i&&(a.skipAnimations=i),c=t,Array.isArray(c)&&c.some(t=>Array.isArray(t)||t?.sequence)){const i={...a,...s,scope:e};r&&(i.defaultTransition={...r,...i.defaultTransition}),i.reduceMotion=s?.reduceMotion??i.defaultTransition?.reduceMotion??n,l=new Pu(t,i)}else{const{onComplete:n,...i}=o||{},c={...a,...r,...i},{onUpdate:u}=i,h="number"==typeof t||"string"==typeof t&&("string"==typeof s||Array.isArray(s))?[u||(()=>{}),Array.isArray(s)?s:[t,s],{...c,onUpdate:void 0}]:[t,s,c];l=new Pu([h],{...a,onComplete:n,scope:e},xu(t,s,c,e))}var c;return l}}const Mu=Object.assign(Au(),{addEffect:gs,removeEffect:ys});function Eu(t,e,n,i){const s=[];return function(t,e,n,i,s){if(null==e)return;const o=Es(e,s),r=o.length;for(let e=0;e<r;e++){const s=o[e],a={...i};"function"==typeof a.delay&&(a.delay=a.delay(e,r));for(const e in n){let i=n[e];Array.isArray(i)||(i=[i]);const o={...Ei(a,e)};o.duration&&(o.duration=p(o.duration)),o.delay&&(o.delay=p(o.delay));const r=Ti(s),l=wi(e,o.pseudoElement||""),c=r.get(l);c&&c.stop(),t.push({map:r,key:l,unresolvedKeyframes:i,options:{...o,element:s,name:e,allowFlatten:!a.type&&!a.ease}})}}}(s,t,e,n,i),function(t){for(let e=0;e<t.length;e++){const{unresolvedKeyframes:n,options:i}=t[e],{element:s,name:o,pseudoElement:r}=i;r||null!==n[0]||(n[0]=lc(s,o)),$e(n),ps(n,o),!r&&n.length<2&&n.unshift(lc(s,o)),i.keyframes=n}const e=[];for(let n=0;n<t.length;n++){const{map:i,key:s,options:o}=t[n],r=new Cn(o);i.set(s,r),r.finished.finally(()=>i.delete(s)),e.push(r)}return e}(s)}const Vu=t=>function(e,n,i){return new yi(Eu(e,n,i,t))},ku=Vu(),Du={x:{length:"Width",position:"Left"},y:{length:"Height",position:"Top"}},Cu=new WeakMap;function Ru(t,e,n,s){const o=n[e],{length:r,position:a}=Du[e],l=o.current,c=n.time,u=t[`scroll${a}`];o.current=function(t,e){const n=t===document.scrollingElement,i=n&&document.body||t;let s=Cu.get(i);s||Cu.set(i,s=getComputedStyle(i));const{writingMode:o,flexDirection:r}=s,a="x"===e!==/^[vs]/.test(o);return(a?"rtl"===s.direction!=("sideways-lr"===o):o.endsWith("rl"))!==(!n&&s.display.includes("flex")&&(a!==("c"===r[0])?r:s.flexWrap).endsWith("reverse"))}(t,e)?-u||0:u,o.containerLength=t[`client${r}`],o.targetLength=t[`scroll${r}`],o.scrollLength=o.targetLength-o.containerLength,o.offset.length=0,o.offset[0]=0,o.offset[1]=o.scrollLength,o.progress=i(0,1,h(0,o.scrollLength,o.current));const d=s-c;o.velocity=d>50?0:f(o.current-l,d)}const Lu={start:0,center:.5,end:1};function ju(t,e,n=0){let i=0;if(t in Lu&&(t=Lu[t]),"string"==typeof t){const e=parseFloat(t);t.endsWith("px")?i=e:t.endsWith("%")?t=e/100:t.endsWith("vw")?i=e/100*document.documentElement.clientWidth:t.endsWith("vh")?i=e/100*document.documentElement.clientHeight:t=e}return"number"==typeof t&&(i=e*t),n+i}const Bu=[0,0];function Ou(t,e,n,i){let s=Array.isArray(t)?t:Bu,o=0,r=0;return"number"==typeof t?s=[t,t]:"string"==typeof t&&(s=(t=t.trim()).includes(" ")?t.split(" "):[t,Lu[t]?t:"0"]),o=ju(s[0],n,i),r=ju(s[1],e),o-r}const Iu=[[0,0],[1,1]];function Fu(t,e){const n=t.length-1;if(n<1)return 0;const i=t[0]>t[n],s=e=>t[i?n-e:e];if(t[0]===t[1]&&e<s(0))return i?1:0;let o=0;for(;o<n-1&&e>=s(o+1);)o++;const r=(o+h(s(o),s(o+1),e))/n;return i?1-r:r}function Wu(t,e,n,s={}){const{target:o}=s,r=o||s.offset;return{measure:e=>{if(r){n.time=e.time;for(const t in Du){const i=t,{offset:s}=n[i];Object.assign(n[i],e[i]),n[i].offset=s}if(o&&o!==t){const e=function(t,e){const n={x:0,y:0};let i=t;for(;i&&i!==e;)if(Ts(i))n.x+=i.offsetLeft,n.y+=i.offsetTop,i=i.offsetParent;else if("svg"===i.tagName){const t=i.getBoundingClientRect();i=i.parentElement;const e=i.getBoundingClientRect();n.x+=t.left-e.left,n.y+=t.top-e.top}else{if(!(i instanceof SVGGraphicsElement))break;{const{x:t,y:e}=i.getBBox();n.x+=t,n.y+=e;let s=null,o=i.parentNode;for(;!s;)"svg"===o.tagName&&(s=o),o=i.parentNode;i=s}}return n}(o,t),i=function(t){return"getBBox"in t&&"svg"!==t.tagName?t.getBBox():{width:t.clientWidth,height:t.clientHeight}}(o);n.x.targetOffset=e.x,n.y.targetOffset=e.y,n.x.targetLength=i.width,n.y.targetLength=i.height}!function(t,{offset:e=Iu}){for(const n in Du){const s=t[n];s.offset.length=0;for(let t=0;t<e.length;t++)s.offset[t]=Ou(e[t],s.containerLength,s.targetLength,s.targetOffset);s.progress=i(0,1,Fu(s.offset,s.current))}}(n,s)}},notify:t=>e(r?n:t)}}const Nu=new WeakMap,Uu=new WeakMap,$u=new WeakMap,zu=new WeakMap,Ku=t=>t===document.scrollingElement?window:t;function Yu(t,{container:e=document.scrollingElement,trackContentSize:n=!1,...i}={}){if(!e)return c;let s=$u.get(e);s||(s=new Set,$u.set(e,s));const o=Wu(e,t,{time:0,x:{current:0,offset:[],progress:0,scrollLength:0,targetOffset:0,targetLength:0,containerLength:0,velocity:0},y:{current:0,offset:[],progress:0,scrollLength:0,targetOffset:0,targetLength:0,containerLength:0,velocity:0}},i);if(s.add(o),!Nu.has(e)){const t={time:0,x:{current:0,offset:[],progress:0,scrollLength:0,targetOffset:0,targetLength:0,containerLength:0,velocity:0},y:{current:0,offset:[],progress:0,scrollLength:0,targetOffset:0,targetLength:0,containerLength:0,velocity:0}},n=()=>{!function(t,e,n){for(const i in Du)Ru(t,i,e,n);e.time=n}(e,t,F.timestamp);for(const e of s)e.measure(t);Kt.preUpdate(i)},i=()=>{for(const e of s)e.notify(t)},o=()=>Kt.read(n);Nu.set(e,o);const r=Ku(e);window.addEventListener("resize",o),e!==document.documentElement&&Uu.set(e,pl(e,o)),r.addEventListener("scroll",o),o()}if(n&&!zu.has(e)){const t=Nu.get(e),n={width:e.scrollWidth,height:e.scrollHeight},i=()=>{const i=e.scrollWidth,s=e.scrollHeight;n.width===i&&n.height===s||(t(),n.width=i,n.height=s)},s=Kt.read(i,!0);zu.set(e,s)}const r=Nu.get(e);return Kt.read(r,!1,!0),()=>{Yt(r);const t=$u.get(e);if(!t)return;if(t.delete(o),t.size)return;$u.delete(e);const n=Nu.get(e);Nu.delete(e),n&&(Ku(e).removeEventListener("scroll",n),Uu.get(e)?.(),window.removeEventListener("resize",n));const i=zu.get(e);i&&(Yt(i),zu.delete(e))}}const Xu=new Map;const Gu=t=>{if(/v/u.test(t))return[];const e=Ou(t,0,0,0);return[Ou(t,0,1,0)-e,e-Ou(t,1,0,0),e]},qu=([t,e,n])=>!n&&(0===e||1===e)&&`${e?"entry":"exit"}-crossing ${100*t}%`;function Hu(t,e){const{target:n,container:i,axis:s}=e,o=n&&function(t=Iu){if(2!==t.length)return;const[e,n]=t.map(Gu),i=[qu(e),qu(n)],s=n[0]-e[0],o=e[1]-n[1];return i[0]&&i[1]&&(s||o)?{points:i,a:s,b:o,cover:!e[0]&&1===s&&1===o}:void 0}(e.offset),r=function(t){return"undefined"!=typeof window&&(t?Sn():bn())}(n)&&(n?!!o:!e.offset),a=new Map,l=new Set;let c,u=!1;const h=(t,e)=>{const[n,i]=o.points;e.effect.updateTiming({direction:u?"normal"===t?"reverse":"alternate-reverse":t}),Object.assign(e,{rangeStart:u?i:n,rangeEnd:u?n:i}),e.play()},d=[t.attachTimeline({get timeline(){return r?function({container:t,target:e,axis:n}){let i=Xu.get(t);i||(i=new Map,Xu.set(t,i));const s=e??"self";let o=i.get(s);return o||(o={},i.set(s,o)),o[n]||(o[n]=e?new ViewTimeline({subject:e,axis:n}):new ScrollTimeline({source:t,axis:n}))}(e):void 0},onAttach:o&&(t=>{const e=t.effect.getTiming().direction;a.set(t,e),h(e,t)}),observe:t=>(t.pause(),l.add(t),c||(c=Yu(t=>{l.forEach(e=>{e.time=e.iterationDuration*t[s].progress})},e)),()=>l.delete(t))})];if(r&&o){const{a:t,b:e}=o,r="y"===s?"clientHeight":"clientWidth",l=()=>{u!==(u=t*n[r]+e*i[r]<0)&&a.forEach(h)};l(),t*e<0&&d.push(pl(l),pl([n,i],l))}return()=>{d.forEach(t=>t()),c?.()}}const _u={some:0,all:1};t.AsyncMotionValueAnimation=mi,t.DOMKeyframesResolver=us,t.DOMVisualElement=Da,t.DocumentProjectionNode=da,t.Feature=class{constructor(t){this.isMounted=!1,this.node=t}update(){}},t.FlatTree=Lr,t.GroupAnimation=fi,t.GroupAnimationWithThen=yi,t.HTMLProjectionNode=ma,t.HTMLVisualElement=ja,t.JSAnimation=Me,t.KeyframeResolver=yn,t.LayoutAnimationBuilder=_a,t.MotionGlobalConfig=s,t.MotionValue=Pi,t.MotionValueState=ks,t.NativeAnimation=Cn,t.NativeAnimationExtended=jn,t.NativeAnimationWrapper=vi,t.NodeStack=Ar,t.ObjectVisualElement=class extends ka{constructor(){super(...arguments),this.type="object"}readValueFromInstance(t,e){if(function(t,e){return t in e}(e,t)){const n=t[e];if("string"==typeof n||"number"==typeof n)return n}}getBaseTargetFromProps(){}removeValueFromRenderState(t,e){delete e.output[t]}measureInstanceViewportBox(){return{x:{min:0,max:0},y:{min:0,max:0}}}build(t,e){Object.assign(t.output,e)}renderInstance(t,{output:e}){Object.assign(t,e)}sortInstanceNodePosition(){return 0}},t.PanSession=yl,t.SVGVisualElement=class extends Da{constructor(){super(...arguments),this.type="svg",this.isSVGTag=!1,this.measureInstanceViewportBox=gr}getBaseTargetFromProps(t,e){return tn.has(e)?super.getBaseTargetFromProps(t,e)??_e(e):t[e]}getDefaultValue(t){return tn.has(t)?this.latestValues[t]??_e(t):void 0}readValueFromInstance(t,e){if(tn.has(e)){const t=Oe(e);return t&&t.default||0}if($s.includes(e)){const n=getComputedStyle(t)[e];if("string"==typeof n&&n)return n.trim()}return e=Xc.has(e)?e:Is(e),t.getAttribute(e)}scrapeMotionValuesFromProps(t,e,n){return Hc(t,e,n)}build(t,e,n){zs(t,e,this.isSVGTag,n.transformTemplate,n.style)}renderInstance(t,e,n,i){qc(t,e,0,i)}mount(t){this.isSVGTag=Gc(t.tagName),super.mount(t)}},t.SubscriptionManager=d,t.ViewTransitionBuilder=Yc,t.VisualElement=ka,t.VisualElementDragControls=Nl,t.acceleratedValues=In,t.acquireProjectionNode=function(t){const e=Ua.get(t)||fa.get(t)?.projection;return e?.instance?[e,()=>{}]:Xa(t)},t.activeScope=Ss,t.addAttrValue=Ks,t.addBuilderToScope=As,t.addDomEvent=ha,t.addEffect=gs,t.addPinchListeners=Ql,t.addPointerEvent=el,t.addPointerInfo=tl,t.addSVGValue=Xs,t.addScaleCorrector=function(t){for(const e in t)Ro[e]=t[e],K(e)&&(Ro[e].isCSSVariable=!0)},t.addStyleValue=Ls,t.addToScope=Ps,t.addUniqueItem=e,t.addValueToWillChange=Zi,t.alpha=_,t.analyseComplexValue=Tt,t.animate=Mu,t.animateEffectSubject=ws,t.animateElement=Ao,t.animateLayout=function(t,e,n){const{scope:i,updateDom:s,defaultOptions:o}=Za(t,e,n),r=new _a(i,s,{...Ss.current?.transition,...o});return As(r),r},t.animateMini=ku,t.animateMotionValue=ji,t.animateSingleValue=Co,t.animateTarget=ns,t.animateValue=function(t){return new Me(t)},t.animateValues=xs,t.animateVariant=is,t.animateView=function(t,e={}){const n=new Yc(t,e);return As(n),n},t.animateVisualElement=ss,t.animationMapKey=wi,t.anticipate=M,t.applyAxisDelta=co,t.applyBoxDelta=uo,t.applyGeneratorOptions=Dn,t.applyPointDelta=lo,t.applyPxDefaults=ps,t.applyTreeDeltas=mo,t.arc=function(t={}){const e=function({strength:t=.5,peak:e=.5,direction:n,rotate:i=!1}={}){const s=!0===i?1:"number"==typeof i?i:0;let o;return(i,r)=>{const a=r.x-i.x,l=r.y-i.y;let c;c="cw"===n?-t:"ccw"===n?t:(Math.abs(a)>=Math.abs(l)?a:l)<0?-t:t;let u=Ii(i.x,i.y,r.x,r.y,c,e);if(void 0===n){const t=Math.abs(a)<Math.abs(l),n=i.x+a*e,s=i.y+l*e,h=t?Math.sign(u.x-n):Math.sign(u.y-s);void 0!==o&&0!==h&&h!==o?(c=-c,u=Ii(i.x,i.y,r.x,r.y,c,e)):0!==h&&(o=h)}const h=s?Oi(0,i.x,u.x,r.x,i.y,u.y,r.y):0,d=s?Oi(1,i.x,u.x,r.x,i.y,u.y,r.y):0,p=s?v(-180,180,d-h):0;return t=>{const e={x:Bi(t,i.x,u.x,r.x),y:Bi(t,i.y,u.y,r.y)};if(s){const n=Oi(t,i.x,u.x,r.x,i.y,u.y,r.y),o=h+p*t;e.rotate=v(-180,180,n-o)*s}return e}}}(t),n={interpolateProjection(t){const n=t.x.translate,i=t.y.translate;if(!(Math.sqrt(n*n+i*i)<20))return e({x:n,y:i},{x:0,y:0})},animateValues(t,n,i,s,o){if(!("x"in n)&&!("y"in n))return;const r=t("x"),a=t("y"),l=n.x,c=n.y,u=(Array.isArray(l)&&null!=l[0]?l[0]:r?.get())??0,h=(Array.isArray(c)&&null!=c[0]?c[0]:a?.get())??0,d=Array.isArray(l)?l[l.length-1]:l??u,p=Array.isArray(c)?c[c.length-1]:c??h,m=e({x:u,y:h},{x:d,y:p}),f=void 0!==m(0).rotate?t("pathRotation"):void 0,g={delay:s,...Ei(i||{},"x")};delete g.path;const y=Ai(0);y.start(ji("",y,[0,1e3],{...g,isSync:!0,velocity:0,onUpdate:t=>{const e=m(t/1e3);r?.set(e.x),a?.set(e.y),f&&void 0!==e.rotate&&f.set(e.rotate)},onComplete:()=>{r?.set(d),a?.set(p),f?.set(0)},onStop:()=>f?.set(0),onCancel:()=>f?.set(0)})),y.animation&&o.push(y.animation),delete n.x,delete n.y}};return n},t.aspectRatio=Sr,t.attachFollow=vc,t.attachSpring=wc,t.attrEffect=Ys,t.axisDeltaEquals=Pr,t.axisEquals=xr,t.axisEqualsRounded=Tr,t.backIn=P,t.backInOut=A,t.backOut=S,t.bindToScope=Ms,t.boxEquals=wr,t.boxEqualsRounded=br,t.buildHTMLStyles=Fs,t.buildProjectionTransform=Dr,t.buildSVGAttrs=zs,t.buildSVGPath=Us,t.buildTransform=Hn,t.buildTransformer=bt,t.calcAxisDelta=Zo,t.calcBoxDelta=Jo,t.calcChildStagger=bi,t.calcGeneratorDuration=_t,t.calcLength=Ho,t.calcRelativeAxis=Qo,t.calcRelativeAxisPosition=er,t.calcRelativeBox=tr,t.calcRelativePosition=nr,t.camelCaseAttributes=Xc,t.camelToDash=Is,t.cancelFrame=Yt,t.cancelMicrotask=Do,t.cancelSync=su,t.checkVariantsDidChange=Qc,t.circIn=E,t.circInOut=k,t.circOut=V,t.clamp=i,t.cleanDirtyNodes=Yr,t.collectMotionValues=Si,t.color=mt,t.compareByDepth=Rr,t.complex=Pt,t.containsCSSVariable=q,t.convertBoundingBoxToBox=Zs,t.convertBoxToBoundingBox=Js,t.convertOffsetToTimes=pe,t.copyAxisDeltaInto=qo,t.copyAxisInto=Xo,t.copyBoxInto=Go,t.correctBorderRadius=Er,t.correctBoxShadow=Vr,t.createAnimationState=function(t){let e=e=>Promise.all(e.map(({animation:e,options:n})=>ss(t,e,n))),n=tu(),i=!0,s=!1;function o(o){const{props:r,parent:a,manuallyAnimateOnMount:l}=t,{initial:c}=r,u=i||s,h=[],d=(e=c)=>"boolean"!=typeof e&&$i(t,Array.isArray(e)?e[0]:e,t.presenceContext?.custom)||void 0,p=new Map;let m={},f=1/0,g=t;do{g=!1!==g.props.inherit&&g.parent}while(g&&!g.isControllingVariants);const y=u&&Jc(d(c??(g&&g.props.initial))?.transition);if(Zc.forEach((e,i)=>{const s=n[e],c=r[e],d=g&&g.props[e],v=void 0!==c?c:ya(d)||!1===d?d:void 0,x=ya(v),w=e===o?s.isActive:null,T=x&&void 0===c&&!(u&&l);if(s.protectedKeys={...m},!s.isActive&&null===w||!v&&!s.prevProp||ga(v)||"boolean"==typeof v)return;if(!1===w&&(f=i),"exit"===e&&s.isActive&&!0!==w)return void(m={...m,...s.prevResolvedValues});const b=Qc(s.prevProp,v);let S=b||x&&(w&&!T||i>f),P=!1;const A=Array.isArray(v)?v:[v];let M,E={};if(!1!==w)for(const n of A){const{transition:i,transitionEnd:s,...o}=$i(t,n,zi(t,e))||{};E={...E,...o,...s},M=Jc(i)||M}const{prevResolvedValues:V}=s;for(const e in{...V,...E}){if(e in m)continue;const n=E[e],i=V[e],o=Array.isArray(n)&&Array.isArray(i)?!_c(n,i)||b:n!==i;let r;if(o&&null==n)p.has(e)||p.set(e,s.prevOut);else if(o||void 0!==n&&p.has(e)){S=!0,r=p.get(e)||y,p.delete(e)&&(P=!0),s.needsAnimating[e]=!0;const n=t.getValue(e);n&&(n.liveStyle=!1)}else s.protectedKeys[e]=!0;s.out[e]=r}if(s.prevProp=v,s.prevResolvedValues=E,s.prevOut=M,s.isActive&&(m={...m,...E}),S&&(!T||!b||P))for(const n of A){const i={type:e};if("string"==typeof n&&u&&l&&a?.enteringChildren){const e=$i(a,n)?.transition?.delayChildren;i.delay=bi(a.enteringChildren,t,e)}h.push({animation:n,options:i})}}),p.size){const e={},n=d();let i=n?.transition;p.forEach((s,o)=>{s&&(i={...i||t.getDefaultTransition(),[o]:s});const a=t.getValue(o);a&&(a.liveStyle=!0);const l=n&&!Array.isArray(c)?n[o]:void 0,u=t.getBaseTargetFromProps(r,o);e[o]=(void 0!==l?l:void 0===u||Hi(u)?void 0===t.initialValues[o]?t.baseTarget[o]:void 0:u)??null}),i&&(e.transition=i),h.push({animation:e})}const v=u&&t.blockInitialAnimation||i&&!l&&(!1===r.initial||r.initial===r.animate);return i=s=!1,!v&&h.length?e(h):Promise.resolve()}return{animateChanges:o,setActive:function(e,i){if(n[e].isActive===i)return Promise.resolve();t.variantChildren?.forEach(t=>t.animationState?.setActive(e,i)),n[e].isActive=i;const s=o(e);for(const t in n)n[t].protectedKeys={};return s},setAnimateFunction:n=>{e=n(t)},getState:()=>n,reset:()=>{n=tu(),s=!0}}},t.createAxis=fr,t.createAxisDelta=pr,t.createBox=gr,t.createDelta=mr,t.createEffect=Ds,t.createGeneratorEasing=Zt,t.createProjectionNode=Ur,t.createRenderBatcher=zt,t.createScopedAnimate=Au,t.cubicBezier=w,t.cubicBezierAsString=An,t.defaultEasing=me,t.defaultOffset=de,t.defaultTransformValue=_e,t.defaultValueTypes=Be,t.degrees=at,t.delay=Bo,t.delayInSeconds=Bo,t.dimensionValueTypes=rs,t.distance=ml,t.distance2D=fl,t.drag=function(t,e={}){const n=(({axis:t,constraints:e,elastic:n,momentum:i,transition:s,snapToOrigin:o,directionLock:r,propagation:a,onStart:l,onMove:c,onEnd:u,onDirectionLock:h,onTransitionEnd:d,onMeasureConstraints:p,x:m,y:f})=>({drag:t||!0,_dragX:m||f&&Ai(0),_dragY:f||m&&Ai(0),dragConstraints:e,dragElastic:n,dragMomentum:i,dragTransition:s,dragSnapToOrigin:o,dragDirectionLock:r,dragPropagation:a,onDragStart:l,onDrag:c,onDragEnd:u,onDirectionLock:h,onDragTransitionEnd:d,onMeasureDragConstraints:p}))(e),i=Ss.current;if(i)for(const t in n){const e=n[t];"function"==typeof e&&(n[t]=i.bind(e))}const s=Es(t).map(t=>{i?.track(t);const[s,o]=Wa(t);s.setOptions({alwaysMeasureLayout:!0});const r=new Nl(fa.get(t),()=>n),a=r.addListeners(),l=function(t,e){const{style:n}=t,i=t.getAttribute("draggable"),s=Yl.map(t=>n.getPropertyValue(t)),o=e?"pan-"+("x"===e?"y":"x"):"none";return Yl.forEach((t,e)=>n.setProperty(t,e<3?"none":o)),t.setAttribute("draggable","false"),()=>{Yl.forEach((t,e)=>n.setProperty(t,s[e])),null===i?t.removeAttribute("draggable"):t.setAttribute("draggable",i)}}(t,e.axis);return()=>{l(),a?.(),r.cancel(),r.stopAnimation(),o()}});return Ps(()=>s.forEach(t=>t()))},t.eachAxis=Cr,t.easeIn=D,t.easeInOut=R,t.easeOut=C,t.easingDefinitionToFunction=I,t.elementDragControls=Wl,t.expectsResolvedDragConstraints=function({dragConstraints:t,onMeasureDragConstraints:e}){return Ul(t)&&!!e},t.extractEventInfo=Qa,t.fillOffset=he,t.fillWildcards=$e,t.findDimensionValueType=as,t.findEffect=vs,t.findValueType=t=>Tc.find(os(t)),t.flushKeyframeResolvers=gn,t.flushLayoutSnapshots=Ha,t.followValue=function(t,e){const n=Ai(Hi(t)?t.get():t);return vc(n,t,e),n},t.frame=Kt,t.frameData=F,t.frameSteps=Xt,t.generateLinearEasing=qt,t.getAnimatableNone=Ue,t.getAnimationMap=Ti,t.getComputedStyle=lc,t.getDefaultTransition=Ci,t.getDefaultValueType=Oe,t.getEasingForSegment=j,t.getFeatureDefinitions=function(){return Va},t.getFinalKeyframe=ye,t.getMixer=Ot,t.getOptimisedAppearId=Qi,t.getOriginIndex=function(t,e){if("first"===t)return 0;{const n=e-1;return"last"===t?n:n/2}},t.getSpringOptions=re,t.getValueAsType=zn,t.getValueTransition=Ei,t.getVariableValue=Ni,t.getVariantContext=function t(e){if(!e)return;if(!e.isControllingVariants){const n=e.parent&&t(e.parent)||{};return void 0!==e.props.initial&&(n.initial=e.props.initial),n}const n={};for(let t=0;t<eu;t++){const i=xa[t],s=e.props[i];(ya(s)||!1===s)&&(n[i]=s)}return n},t.getViewAnimationLayerInfo=Lc,t.getViewAnimations=jc,t.globalProjectionState=jr,t.handOffElementState=Eo,t.has2DTranslate=oo,t.hasComplexValues=wt,t.hasReducedMotionListener=Pa,t.hasScale=eo,t.hasTransform=io,t.hasWarned=function(t){return g.has(t)},t.hex=ot,t.hover=function(t,e,n={}){e=Ms(e);const[i,s,o]=Xl(t,n);return i.forEach(t=>{let n,i=!1,o=!1;const r=e=>{n&&(n(e),n=void 0),t.removeEventListener("pointerleave",l)},a=t=>{i=!1,window.removeEventListener("pointerup",a),window.removeEventListener("pointercancel",a),o&&(o=!1,r(t))},l=t=>{"touch"!==t.pointerType&&(i?o=!0:r(t))};t.addEventListener("pointerenter",i=>{if("touch"===i.pointerType||Dl())return;o=!1;const r=e(t,i);"function"==typeof r&&(n=r,t.addEventListener("pointerleave",l,s))},s),t.addEventListener("pointerdown",()=>{i=!0,window.addEventListener("pointerup",a,s),window.addEventListener("pointercancel",a,s)},s)}),o},t.hsla=pt,t.hslaToRgba=Mt,t.inView=function(t,e,{root:n,margin:i,amount:s="some"}={}){const o=Es(t);e=Ms(e);const r=new WeakMap,a=new IntersectionObserver(t=>{t.forEach(t=>{const n=r.get(t.target);if(t.isIntersecting!==Boolean(n))if(t.isIntersecting){const n=e(t.target,t);"function"==typeof n?r.set(t.target,n):a.unobserve(t.target)}else"function"==typeof n&&(n(t),r.delete(t.target))})},{root:n,rootMargin:i,threshold:"number"==typeof s?s:_u[s]});return o.forEach(t=>a.observe(t)),Ps(()=>a.disconnect())},t.inertia=ce,t.initPrefersReducedMotion=Ma,t.interpolate=ue,t.invariant=()=>{},t.invisibleValues=Lt,t.isAnimationControls=ga,t.isBezierDefinition=B,t.isCSSVariableName=K,t.isCSSVariableToken=X,t.isControllingVariants=wa,t.isDeltaZero=vr,t.isDragActive=Dl,t.isDragging=kl,t.isEasingArray=L,t.isElementKeyboardAccessible=Ml,t.isElementTextInput=Vl,t.isForcedMotionValue=Ra,t.isGenerator=kn,t.isHTMLElement=Ts,t.isKeyframesTarget=Yi,t.isMotionValue=Hi,t.isNear=_o,t.isNodeOrChild=ec,t.isNumericalString=o,t.isObject=r,t.isPrimaryPointer=Ja,t.isSVGElement=bs,t.isSVGSVGElement=Oo,t.isSVGTag=Gc,t.isTransitionDefined=Li,t.isVariantLabel=ya,t.isVariantNode=Ta,t.isWaapiSupportedEasing=function t(e){return Boolean("function"==typeof e&&Pn()||!e||"string"==typeof e&&(e in Mn||Pn())||B(e)||Array.isArray(e)&&e.every(t))},t.isWillChangeMotionValue=_i,t.isZeroValueString=a,t.keyframes=fe,t.makeAnimationInstant=On,t.mapEasingToNativeEasing=En,t.mapValue=function(t,e,n,i){const s=dc(e,n,i);return xc(()=>s(t.get()))},t.maxGeneratorDuration=Ht,t.measurePageBox=wo,t.measureViewportBox=xo,t.memo=l,t.microtask=ko,t.millisecondsToSeconds=m,t.mirrorEasing=T,t.mix=Ut,t.mixArray=It,t.mixColor=Rt,t.mixComplex=Wt,t.mixImmediate=Et,t.mixLinearColor=kt,t.mixNumber=Vt,t.mixObject=Ft,t.mixValues=Uo,t.mixVisibility=jt,t.motionValue=Ai,t.moveItem=function([...t],e,n){const i=e<0?t.length+e:e;if(i>=0&&i<t.length){const i=n<0?t.length+n:n,[s]=t.splice(e,1);t.splice(i,0,s)}return t},t.nodeGroup=function(){const t=new Set,e=new WeakMap,n=()=>t.forEach(nu);return{add:i=>{t.add(i),e.set(i,i.addEventListener("willUpdate",n))},remove:i=>{t.delete(i);const s=e.get(i);s&&(s(),e.delete(i)),n()},dirty:n}},t.noop=c,t.number=H,t.numberValueTypes=je,t.optimizedAppearDataAttribute=Ji,t.optimizedAppearDataId="framerAppearId",t.originProps=Cs,t.parseAnimateLayoutArgs=Za,t.parseCSSVariable=Wi,t.parseValueFromTransform=Ze,t.percent=lt,t.pinch=function(t,e,n={}){let i=()=>{};"function"==typeof e?i=e:e&&(n=e);const s=Ss.current;if(s){const t=s.bind(i);i=(e,n)=>{const i=t(e,n);if("object"!=typeof i)return i;const o={};for(const t in i){const e=t,n=i[e];o[e]=n&&s.bind(n)}return o}}const o=Es(t).map(t=>{s?.track(t);const{style:e}=t,o=e.touchAction;e.touchAction="none";const r=Ql(t,()=>(t=>{const e=fa.get(t),n=bs(t)?qs:Bs;return tc.map(i=>{if(e)return e.getValue(i,"scale"===i?1:0);let s=n.get(t,i);return s||(s=Ai(js(t,i)),n(t,{[i]:s})),s})})(t),()=>n,i);return()=>{r(),e.touchAction=o}});return Ps(()=>o.forEach(t=>t()))},t.pipe=u,t.pixelsToPercent=Mr,t.positionalKeys=Ki,t.prefersReducedMotion=Sa,t.press=function(t,e,n={}){e=Ms(e);const[i,s,o]=Xl(t,n),r=new WeakMap,a=t=>{const i=t.currentTarget;if(!Ja(t)||Dl())return;if(oc.has(t))return;n.stopPropagation&&oc.add(t);const{count:o=1,countTimeout:a=.3,hold:l=0,repeat:c}=n,u=U.now(),h=p(l),d=p(a);let m=r.get(i);m?.expire(rc(m.event,t,100))?m=void 0:m&&(Yt(m.expire),r.delete(i));const f=m?m.count+1:1,g=f>=o,y=g&&(l||c);let v,x=!l,w=0;if(nc.add(i),m)v=m.handlers;else{const n=e(i,t);v="function"==typeof n?{onComplete:n}:n||{}}g&&x&&v.onActive?.();const T=p(c);let b=h||T,S=u+b,P=!0;const A=()=>{if(s.signal.aborted)return Yt(A);let t=Math.min(1-(S-U.now())/b,1);P&&t<1&&(t=0),P=!1,v.onHold?.(t),t<1||(x?v.onRepeat?.(++w):(x=!0,v.onActive?.()),c?(P=!0,S+=b=T):Yt(A))},M={...s,capture:!0},E=(e,n)=>{if(Ja(e))if(window.removeEventListener("pointerup",V,M),window.removeEventListener("pointercancel",k,M),window.removeEventListener("pointermove",D,M),i.removeEventListener("contextmenu",ac),Yt(A),nc.delete(i),Dl()&&(n=!1),n&&!g){const n=U.now(),o=t=>{const a=s.signal.aborted;if(a||!0===t||U.now()-n>d)return Yt(o),r.delete(i),a||v.onComplete?.(e,{success:!1}),!0};r.set(i,{count:f,event:t,handlers:v,expire:o}),Kt.update(o,!0)}else v.onComplete?.(e,{success:n&&x})},V=t=>{E(t,i===window||i===document||n.useGlobalTarget||ec(i,t.target))},k=t=>{E(t,!1)},D=e=>{Ja(e)&&((c||!x)&&rc(t,e,8)||o>1&&Dl())&&k(e)};window.addEventListener("pointerup",V,M),window.addEventListener("pointercancel",k,M),(y||o>1)&&window.addEventListener("pointermove",D,M),y&&(Kt.update(A,!0),i.addEventListener("contextmenu",ac,{...s,passive:!1}))};return i.forEach(t=>{(n.useGlobalTarget?window:t).addEventListener("pointerdown",a,s),Ts(t)&&(t.addEventListener("focus",()=>((t,e)=>{let n=!1;const i=ic(()=>{n||nc.has(t)||(n=!0,sc(t,"down"))}),s=ic(()=>{n&&(n=!1,sc(t,"up"))});t.addEventListener("keydown",i,e),t.addEventListener("keyup",s,e),t.addEventListener("blur",()=>{t.removeEventListener("keydown",i),t.removeEventListener("keyup",s),n&&sc(t,"cancel")},{...e,once:!0})})(t,s),s),Ml(t)||t.hasAttribute("tabindex")||(t.tabIndex=0))}),o},t.processFrame=(t=U.now())=>{if(F.isProcessing)return;const e=t-F.timestamp;F.delta=s.useManualTiming?e:Math.max(Math.min(e,40),1),U.set(F.timestamp=t),F.isProcessing=!0;for(const t in Xt)Xt[t].process(F);F.isProcessing=!1},t.progress=h,t.progressPercentage=dt,t.propEffect=Vo,t.propagateDirtyNodes=Kr,t.px=ct,t.readSVGValue=Gs,t.readStyleValue=js,t.readTransformValue=Je,t.recordStats=function(){if(Lo.value)throw Lo.value=null,Lo.addProjectionMetrics=null,Lo.countProjection=void 0,new Error("Stats are already being measured");const t=Lo;t.value={layoutProjection:{nodes:[],calculatedTargetDeltas:[],calculatedProjections:[]}},t.addProjectionMetrics=e=>{const{layoutProjection:n}=t.value;n.nodes.push(e.nodes),n.calculatedTargetDeltas.push(e.calculatedTargetDeltas),n.calculatedProjections.push(e.calculatedProjections)};const e={nodes:0,calculatedTargetDeltas:0,calculatedProjections:0};t.countProjection=n=>{void 0!==n?e[hc[n]]++:(t.addProjectionMetrics(e),e.nodes=e.calculatedTargetDeltas=e.calculatedProjections=0)}},t.releaseElement=Mo,t.removeAxisDelta=sr,t.removeAxisTransforms=or,t.removeBoxTransforms=lr,t.removeEffect=ys,t.removeItem=n,t.removePointDelta=ir,t.renderHTML=Ca,t.renderSVG=qc,t.resize=pl,t.resolveElements=Es,t.resolveMotionValue=Io,t.resolveTransition=Mi,t.resolveVariant=$i,t.resolveVariantFromProps=Ui,t.reverseEasing=b,t.rgbUnit=nt,t.rgba=it,t.rootProjectionNode=pa,t.round=Ae,t.sampleDelta=10,t.scale=Z,t.scaleCorrectors=Ro,t.scalePoint=ao,t.scopeMotion=function(...t){const e="function"==typeof t[0]?void 0:t.shift(),[i,s={}]=t,{transition:o,matchMedia:r}=s,a=[],l=new Map;let c=[],u=!1;const h={root:Es(e)[0],transition:o,add:t=>(c.push(t),()=>n(c,t)),bind:t=>(...e)=>{const n=y.run(()=>t(...e));return"function"==typeof n?h.bind(n):n},track(t){l.has(t)||l.set(t,t.getAttribute("style"))}},d=t=>{const e=c;c=[];for(let t=e.length-1;t>=0;t--)e[t]();t&&l.forEach((t,e)=>{Mo(e),null===t?e.removeAttribute("style"):e.setAttribute("style",t)}),l.clear()},p=()=>{y.state="active";let t=!a.length;y.media={};for(const[e,n]of a)t=(y.media[e]=n.matches)||t;if(t&&i){const t=y.run(()=>i(y));"function"==typeof t&&h.add(t)}},m=()=>{u||(u=!0,queueMicrotask(()=>{u=!1,a.length&&y.refresh()}))},f=t=>{y.state=t?"cancelled":"stopped";for(const[,t]of a)t.removeEventListener("change",m);a.length=0,d(t)},g=(t,e)=>{const n=Ss.current;Ss.current=t;try{return e()}finally{Ss.current=n}},y={state:"active",media:{},run:t=>g(h,t),ignore:t=>g(void 0,t),bind:h.bind,stop:()=>f(),cancel:()=>f(!0),refresh(){d(!0),p()}};if(r&&"undefined"!=typeof window){const t="string"==typeof r?{matches:r}:r;for(const e in t){const n=window.matchMedia(uc(t[e]));n.addEventListener("change",m),a.push([e,n])}}return Ps(y.cancel),p(),y},t.scrapeHTMLMotionValuesFromProps=La,t.scrapeSVGMotionValuesFromProps=Hc,t.scroll=function(t,{axis:e="y",source:n,container:i=document.scrollingElement,...s}={}){if(!i)return c;const o={axis:e,container:n||i,...s};if("function"==typeof t){const n=Ms(t);return Ps(Yu(t=>n(t[e].progress,t),o))}return Ps(Hu(t,o))},t.scrollInfo=Yu,t.secondsToMilliseconds=p,t.setDragLock=Cl,t.setFeatureDefinitions=function(t){Va=t},t.setStyle=xn,t.setTarget=qi,t.spring=le,t.springValue=function(t,e){const n=Ai(Hi(t)?t.get():t);return wc(n,t,e),n},t.stagger=function(t=.1,{startDelay:e=0,from:n=0,ease:i,grid:s}={}){const o={};return(r,a)=>{let l=o[a];if(!l){const[t,e]=s||[1/0,1],i=Math.min(t,a)-1,r=Math.max(e,Math.ceil(a/t))-1,c="number"==typeof n,u="first"===n?0:"last"===n?1:.5,h=c?n%t:i*u,d=c?Math.floor(n/t):r*u;l=o[a]=[];for(let e=0;e<a;e++){const s=e%t,o=Math.floor(e/t),a=Math.min(s,i-s),c=Math.min(o,r-o);if("random"===n){const t=Math.random()*(e+1)|0;l[e]=l[t],l[t]=e}else l[e]="edges"===n?Math.min(i?a:c,r?c:a):Math.hypot(s-h,o-d)}l.push(s?Math.max(...l):a)}let c=t*l[r];const u=t*l[a];if(i&&u){c=I(i)(c/u)*u}return e+c}},t.startWaapiAnimation=Vn,t.statsBuffer=Lo,t.steps=function(t,e="end"){return n=>{const s=(n="end"===e?Math.min(n,.999):Math.max(n,.001))*t,o="end"===e?Math.floor(s):Math.ceil(s);return i(0,1,o/t)}},t.styleEffect=Os,t.styleSubjectEffect=Bs,t.supportedWaapiEasing=Mn,t.supportsBrowserAnimation=$n,t.supportsFlags=wn,t.supportsLinearEasing=Pn,t.supportsPartialKeyframes=ms,t.supportsScrollTimeline=bn,t.supportsViewTimeline=Sn,t.supportsWaapi=Un,t.svgEffect=Hs,t.svgSubjectEffect=qs,t.sync=iu,t.testValueType=os,t.time=U,t.toMediaQuery=uc,t.transform=dc,t.transformAxis=go,t.transformBox=vo,t.transformBoxPoints=Qs,t.transformPropOrder=Qe,t.transformProps=tn,t.transformValue=xc,t.transformValueTypes=Le,t.translateAxis=fo,t.updateMotionValuesFromProps=ba,t.variantPriorityOrder=va,t.variantProps=xa,t.velocityPerSecond=f,t.vh=ut,t.visualElementStore=fa,t.vw=ht,t.warnOnce=y,t.warning=()=>{},t.wrap=v});

return exports;
})();
// IMPEX chat website (ADR-0026). Plain JavaScript, no framework and nothing loaded from anywhere else.
// It talks to the local API with the token the launcher passed after "#", which a browser never sends on.
function animateThoughtOrbit(container) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 10");
  svg.setAttribute("aria-hidden", "true");
  const points = [1, -1].map((direction) => {
    const point = document.createElementNS(svg.namespaceURI, "circle");
    point.setAttribute("cx", 12 + direction * 6);
    point.setAttribute("cy", "5");
    point.setAttribute("r", "1.7");
    point.setAttribute("fill", "currentColor");
    svg.append(point);
    return { point, direction };
  });
  container.prepend(svg);
  const animation = impexMotion.animate(0, 2 * Math.PI, {
    duration: 1.65, repeat: Infinity, ease: "linear",
    onUpdate(angle) {
      for (const { point, direction } of points) {
        const depth = direction * Math.sin(angle);
        point.setAttribute("cx", 12 + direction * 6 * Math.cos(angle));
        point.setAttribute("cy", 5 + depth * 2.5);
        point.setAttribute("r", 1.65 + depth * 0.45);
        point.setAttribute("opacity", 0.72 + depth * 0.28);
      }
    },
  });
  return () => { animation.stop(); svg.remove(); };
}

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v === null || v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ---------------------------------------------------------------- sign-in
const fromHash = new URLSearchParams(location.hash.slice(1)).get("token");
if (fromHash) {
  store.set("impex.token", fromHash);
  history.replaceState(null, "", location.pathname);
}
const token = store.get("impex.token");

const desktopShell = /\bElectron\//.test(navigator.userAgent);
// IMPEX Dive is part of the desktop app (ADR-0393): it catches this address and opens its bar.
if (desktopShell && $("dive-btn")) { $("dive-btn").hidden = false; $("dive-btn").onclick = () => window.open("impex://dive"); }
// T3 Code is part of the desktop app too (ADR-0491): the app catches this address and opens T3 Code's window.
if (desktopShell && $("t3code-btn")) { $("t3code-btn").hidden = false; $("t3code-btn").onclick = () => window.open("impex://t3code"); }
function addWebLogo(target, size) {
  if (desktopShell) return;
  const logo = new Image(size, size);
  logo.src = "/icon-512.png?v=mascot-fit";
  logo.alt = "";
  target.prepend(logo);
}
addWebLogo($("brand"), 40);

// No key on this browser (the phone, a new PC browser): sign in once with email and password.
function signInPage(note) {
  store.set("impex.token", null);
  const wrap = document.createElement("div");
  wrap.className = "login";
  wrap.innerHTML = `<form class="login-card" autocomplete="on">
    <h1>Sign in to IMPEX</h1>
    <p class="login-note"></p>
    <input id="login-email" name="email" type="email" autocomplete="username" placeholder="Email" required>
    <input id="login-pass" name="password" type="password" autocomplete="current-password" placeholder="Password" required>
    <button type="submit">Sign in</button>
    <button type="button" class="login-key-toggle">Use my access key instead</button>
  </form>`;
  addWebLogo(wrap.querySelector("form"), 72);
  wrap.querySelector(".login-note").textContent = note || "This device will stay signed in.";
  // E-1102: a fresh IMPEX has no email and password, only its access key (the link IMPEX texts you, or IMPEX_API_TOKEN in .env).
  // The form used to be a dead end there: it said to sign in with something that does not exist. The key is checked against
  // the server before it is kept, so a typo shows here and not as "Not signed in" on the next screen.
  const form = wrap.querySelector("form");
  let byKey = false;
  const toggle = wrap.querySelector(".login-key-toggle");
  const setMode = (key) => {
    byKey = key;
    $("login-email").hidden = key;
    $("login-email").required = !key;
    $("login-pass").placeholder = key ? "Access key" : "Password";
    $("login-pass").type = key ? "text" : "password";
    $("login-pass").autocomplete = key ? "off" : "current-password";
    form.querySelector("button[type=submit]").textContent = key ? "Open IMPEX" : "Sign in";
    toggle.textContent = key ? "Use email and password instead" : "Use my access key instead";
    if (key) wrap.querySelector(".login-note").textContent = "Paste the access key from the link IMPEX texted you, or IMPEX_API_TOKEN in its .env file.";
    setTimeout(() => (key ? $("login-pass") : $("login-email")).focus(), 0);
  };
  toggle.onclick = () => setMode(!byKey);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      if (byKey) {
        const key = $("login-pass").value.trim().replace(/^bearer\s+/i, "");
        const probe = await fetch("/v1/state", { headers: { authorization: `Bearer ${key}` } });
        if (!probe.ok) throw new Error(probe.status === 401 ? "That access key is not right. Copy it again, whole." : "Could not reach IMPEX. Is it running?");
        store.set("impex.token", key);
        location.reload();
        return;
      }
      const res = await fetch("/v1/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: $("login-email").value, password: $("login-pass").value }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        if (/not set up/i.test(data.error || "")) setMode(true); // no password exists on this IMPEX: go straight to the key
        throw new Error(/not set up/i.test(data.error || "") ? "There is no password on this IMPEX yet. Use your access key." : data.error || "Could not sign in.");
      }
      store.set("impex.token", data.token);
      location.reload();
    } catch (err) {
      wrap.querySelector(".login-note").textContent = err.message;
      btn.disabled = false;
    }
  };
  document.body.appendChild(wrap);
  setTimeout(() => $("login-email").focus(), 50);
}
if (!token) { if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => signInPage(), { once: true }); else signInPage(); }

const S = {
  session: store.get("impex.session"),
  busy: false,
  abort: null,
  view: "chat",
  info: null, // /v1/state
  over: null, // /v1/overview
  inboxSeen: Number(store.get("impex.inbox") || 0),
  cards: new Map(), // approval id -> element
  proposals: new Set(),
  images: [],
  tab: "memory",
  msgQueue: [], // queued messages waiting for current run to finish
  queueNext: false, // flag: next submit should queue instead of send/abort
  ultracode: store.get("impex.ultracode") === "1",
  deepcode: store.get("impex.deepcode") === "1",
};

// ---------------------------------------------------------------- notifications (ADR-0045)
// The service worker shows what IMPEX pushes, even with the window closed (PC browser, iPhone Home Screen app).
const pushOk = () => "serviceWorker" in navigator && "PushManager" in window && window.isSecureContext && typeof Notification !== "undefined";
let swReg;
async function swReady() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return undefined;
  if (!swReg) swReg = await navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  return swReg;
}
function notifyLocal(title, text) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const body = String(text || "").replace(/[*_#`>]/g, "").slice(0, 300);
  swReady().then((r) => (r ? r.showNotification(title, { body, icon: "/icon-512.png?v=mascot-fit", badge: "/icon-512.png?v=mascot-fit", tag: "impex-reply" }) : new Notification(title, { body, icon: "/icon-512.png?v=mascot-fit" }))).catch(() => {});
}
async function enablePush(test) {
  if (!pushOk()) throw new Error(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone ? "On iPhone, first add IMPEX to your Home Screen (Share, then Add to Home Screen), open it from there, and turn notifications on." : "This browser can't show notifications from IMPEX.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications are blocked for IMPEX in this browser's settings.");
  const reg = await swReady();
  if (!reg) throw new Error("Could not start notifications in this browser.");
  const { key } = await api("/v1/push/key");
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) }));
  await api("/v1/push/subscribe", sub.toJSON());
  if (test) await api("/v1/push/test", {});
}
// Never asked yet: the first tap asks once (an iPhone allows the question only from a tap, in the Home Screen app).
addEventListener("pointerup", () => {
  if (!pushOk() || Notification.permission !== "default" || !token || store.get("impex.pushAsked")) return;
  store.set("impex.pushAsked", "1");
  enablePush(false).then(() => toast("Notifications are on: IMPEX will show banners on this device.", 5000)).catch(() => {});
}, { passive: true });
// Already allowed: keep this device's subscription fresh with IMPEX quietly.
setTimeout(() => { if (pushOk() && Notification.permission === "granted" && token) enablePush(false).catch(() => {}); }, 3000);

// ---------------------------------------------------------------- pop-ups (ADR-0051)
// IMPEX asks Michael something mid-task: a text answer, or "Done" after he did it himself (signing in on IMPEX's
// browser). Shown on every open window; answered once.
const shownPrompts = new Set();
async function pollPrompts() {
  for (;;) {
    if (token && !document.querySelector(".login")) {
      try {
        const { prompts } = await api("/v1/prompts");
        for (const p of prompts) if (!shownPrompts.has(p.id)) { shownPrompts.add(p.id); showPrompt(p); }
        for (const box of document.querySelectorAll(".pop[data-id]")) if (!prompts.some((p) => p.id === box.dataset.id)) box.remove();
      } catch { /* restarting */ }
    }
    await new Promise((r) => setTimeout(r, document.hidden ? 6000 : 2000));
  }
}
function showPrompt(p) {
  beep();
  const wrap = document.createElement("div");
  wrap.className = "pop";
  wrap.dataset.id = p.id;
  wrap.innerHTML = `<form class="pop-card"><div class="pop-title">IMPEX needs you</div><p class="pop-q"></p>${p.kind === "text" ? '<input class="pop-in" autocomplete="off">' : ""}<div class="pop-row"><button type="button" class="pop-skip">Not now</button>${p.kind === "done" ? '<button type="button" class="pop-skip pop-browser">Show browser</button>' : ""}<button type="submit" class="pop-ok">${p.kind === "text" ? "Send" : "Done"}</button></div></form>`;
  wrap.querySelector(".pop-q").textContent = p.question;
  const input = wrap.querySelector(".pop-in");
  if (input && p.placeholder) input.placeholder = p.placeholder;
  const reply = async (answer) => { wrap.remove(); try { await api("/v1/prompts", { id: p.id, answer }); } catch { /* gone */ } };
  wrap.querySelector("form").onsubmit = (e) => { e.preventDefault(); reply(input ? input.value.trim() : "done"); };
  wrap.querySelector(".pop-skip").onclick = () => reply(input ? "(Michael chose not to answer now)" : "(Michael could not do it now)");
  // "Sign in on my browser, then press Done": IMPEX's Chrome window sits off-screen on purpose, so its page is shown
  // here, in the Browser panel. Open it with the pop-up, or nobody can see where to sign in.
  const showBrowser = () => { if ($("browser")?.hidden) $("browser-btn")?.click(); };
  const browserBtn = wrap.querySelector(".pop-browser");
  if (browserBtn) browserBtn.onclick = showBrowser;
  document.body.appendChild(wrap);
  if (p.kind === "done") showBrowser();
  if (input) setTimeout(() => input.focus(), 50);
  if (document.hidden) notifyLocal("IMPEX needs you", p.question);
}
setTimeout(pollPrompts, 1500);

// ---------------------------------------------------------------- tap to hear (ADR-0058)
// A notification was tapped: show the whole message and say it. If the phone blocks sound until a tap, one big
// Listen button plays it.
async function readNotification(id) {
  if (!id || !token) return;
  let m;
  try { m = await api("/v1/push/message/" + encodeURIComponent(id)); } catch { return; }
  history.replaceState(null, "", location.pathname);
  const view = addAssistant({ working: false, tag: m.title });
  await view.finish({ text: m.text }, { instant: true });
  const started = Date.now();
  await say(m.text);
  if (Date.now() - started < 400) {
    const b = el("button", "btn listen-btn", "▶ Listen");
    b.type = "button";
    b.onclick = () => { b.remove(); unlockAudio(); say(m.text); };
    msgs.appendChild(b);
    toBottom(true);
  }
}
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.read) readNotification(e.data.read); });
setTimeout(() => { const m = /[#&]read=([\w]+)/.exec(location.hash); if (m) readNotification(m[1]); }, 1200);

/** Every order goes this way. IMPEX and its window may have to find each other again after one of them started anew: the same request goes once more until they have (ADR-0408). */
async function askImpex(path, options) {
  for (let tries = 0; ; tries++) {
    const res = await fetch(path, options);
    if (res.status !== 409 || res.headers.get("x-impex-window") !== "unknown" || tries >= 12 || (options.signal && options.signal.aborted)) return res;
    await new Promise((r) => setTimeout(r, 700));
  }
}
async function api(path, body, opts = {}) {
  const res = await askImpex(path, {
    method: opts.method || (body !== undefined ? "POST" : "GET"),
    headers: { authorization: "Bearer " + token, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "HTTP " + res.status), { status: res.status, data });
  return data;
}

/** `act`: a button in it, [label, what it does]. */
function toast(text, ms = 3200, act) {
  const t = el("div", "toast", text);
  if (act) {
    const b = el("button", "toast-act", act[0]);
    b.type = "button";
    b.onclick = () => { t.remove(); act[1](); };
    t.appendChild(b);
  }
  $("toasts").appendChild(t);
  setTimeout(() => {
    t.classList.add("is-leaving");
    setTimeout(() => t.remove(), 320);
  }, ms);
}

// ---------------------------------------------------------------- markdown (everything is escaped before any tag is added)
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function inline(raw) {
  const codes = [];
  let s = escapeHtml(raw).replace(/`([^`\n]+)`/g, (_, c) => {
    codes.push(c);
    return "\u0001" + (codes.length - 1) + "\u0001";
  });
  s = s
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])__([^_\s][^_\n]*)__(?=[\s).,!?:;]|$)/g, "$1<strong>$2</strong>")
    .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])_([^_\s][^_\n]*)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  const links = [];
  const keep = (html) => {
    links.push(html);
    return "\u0002" + (links.length - 1) + "\u0002";
  };
  // A picture inside a link's words (the badges of a README) is already a link there: only its words stay.
  const words = (label) => label.replace(/\u0002(\d+)\u0002/g, (_, i) => (links[i] ?? "").replace(/^<a [^>]*>|<\/a>$/g, ""));
  const anchor = (url, label) => keep('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + words(label) + "</a>");
  s = s.replace(/\[([^\]\n]+)\]\((\/v1\/artifacts\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\)/g,
    (_, label, url) => keep('<a href="' + url + '" data-artifact>' + label + "</a>"));
  // A picture from the web is a link, not loaded: opening an answer must not call a stranger's server.
  s = s.replace(/!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => anchor(url, label || "picture"));
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => anchor(url, label));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,!?:;])/g, (_, pre, url) => pre + anchor(url, url));
  return s.replace(/\u0002(\d+)\u0002/g, (_, i) => links[i]).replace(/\u0001(\d+)\u0001/g, (_, i) => "<code>" + codes[i] + "</code>");
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
/** A heading's words. Hashes that close it stand after a space ("## Plan ##"); those of "Learn C#" are its own. */
const headingText = (t) => {
  const s = t.trimEnd(); // by hand: one pattern for all of it took seconds on a line of thousands of spaces
  let end = s.length;
  while (end > 0 && s[end - 1] === "#") end--;
  return end === s.length || (end > 0 && !/\s/.test(s[end - 1])) ? s : s.slice(0, end).trimEnd();
};
const TABLE_ROW = /^\s*\|.*\|\s*$/;
// The line under a table's head: |---|---| with one dash or more per column (E-2940: `|-|-|` was shown as text).
const TABLE_RULE = /^\s*\|\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const tableAt = (lines, i) => TABLE_ROW.test(lines[i]) && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]);
const starts = (line) => /^\s*```/.test(line) || HEADING.test(line) || /^\s*>/.test(line) || LIST.test(line) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line);
const indentOf = (line) => /^\s*/.exec(line)[0].replace(/\t/g, "    ").length;

/** One list from line `i` on, with the lists inside its points: [html, the line after it]. */
function mdList(lines, i) {
  const first = LIST.exec(lines[i]);
  const base = indentOf(lines[i]), ordered = /\d/.test(first[2]);
  const items = [];
  while (i < lines.length) {
    const line = lines[i], m = LIST.exec(line);
    if (m) {
      const depth = indentOf(line);
      if (depth < base) break;
      if (depth >= base + 2 && items.length) { const [inner, next] = mdList(lines, i); items[items.length - 1].inner += inner; i = next; continue; }
      if (/\d/.test(m[2]) !== ordered) break;
      items.push({ text: m[3], inner: "" });
      i++;
    } else if (items.length && line.trim() && indentOf(line) >= 2 && !starts(line)) { items[items.length - 1].text += "\n" + line.trim(); i++; }
    else if (!line.trim() && items.length) {
      // An empty line between two points of one list ("1. …" / "" / "2. …") does not end it: it began again at 1.
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      const m2 = next < lines.length && next - i <= 2 ? LIST.exec(lines[next]) : null;
      if (!m2 || indentOf(lines[next]) < base || (indentOf(lines[next]) < base + 2 && /\d/.test(m2[2]) !== ordered)) break;
      i = next;
    } else break;
  }
  const from = ordered ? Number(/\d+/.exec(first[2])[0]) : 1;
  const point = ({ text, inner }) => {
    const box = /^\[([ xX])\]\s+(.*)$/s.exec(text);
    return box
      ? '<li class="task"><input type="checkbox" disabled' + (box[1] === " " ? "" : " checked") + ' aria-label="' + (box[1] === " " ? "Not done" : "Done") + '"> ' + inline(box[2]).replace(/\n/g, "<br>") + inner + "</li>"
      : "<li>" + inline(text).replace(/\n/g, "<br>") + inner + "</li>";
  };
  const tag = ordered ? "ol" : "ul";
  return ["<" + tag + (ordered && from !== 1 && from < 1e6 ? ' start="' + from + '"' : "") + ">" + items.map(point).join("") + "</" + tag + ">", i];
}

function md(src) {
  const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*```\s*([\w+#.-]{0,24})/.exec(line);
    if (fence) {
      const buf = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push("<pre" + (fence[1] ? ' data-lang="' + escapeHtml(fence[1].toLowerCase()) + '"' : "") + '><button type="button" class="copy">Copy</button><code>' + escapeHtml(buf.join("\n")) + "</code></pre>");
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const h = HEADING.exec(line);
    if (h) { out.push("<h" + h[1].length + ">" + inline(headingText(h[2])) + "</h" + h[1].length + ">"); i++; continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push("<blockquote>" + md(buf.join("\n")) + "</blockquote>");
      continue;
    }
    if (tableAt(lines, i)) {
      // A "|" inside `code` or written "\|" belongs to its cell.
      const cells = (row) => {
        const kept = [];
        const safe = row.trim().replace(/`[^`\n]*`/g, (c) => { kept.push(c); return "\u0003" + (kept.length - 1) + "\u0003"; }).replace(/\\\|/g, "\u0004");
        return safe.replace(/^\||\|$/g, "").split("|").map((c) => inline(c.replace(/\u0004/g, "|").replace(/\u0003(\d+)\u0003/g, (_, n) => kept[n]).trim()));
      };
      const head = cells(line);
      const side = lines[i + 1].trim().replace(/^\||\|$/g, "").split("|").map((c) => (/^\s*:-+:\s*$/.test(c) ? ' class="ta-c"' : /-:\s*$/.test(c) ? ' class="ta-r"' : ""));
      i += 2;
      const rows = [];
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(cells(lines[i++]));
      // Wide tables scroll inside their own box (reachable by keyboard) and never widen the chat.
      out.push('<div class="table-wrap" tabindex="0" role="group" aria-label="Table"><table><thead><tr>' + head.map((c, n) => "<th" + (side[n] ?? "") + ' scope="col">' + c + "</th>").join("") + "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + head.map((_, n) => "<td" + (side[n] ?? "") + ">" + (r[n] ?? "") + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>");
      continue;
    }
    if (LIST.test(line)) {
      const [html, next] = mdList(lines, i);
      out.push(html);
      i = next;
      continue;
    }
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !starts(lines[i]) && !tableAt(lines, i)) buf.push(lines[i++]);
    out.push("<p>" + inline(buf.join("\n")).replace(/\n/g, "<br>") + "</p>");
  }
  return out.join("");
}

/** What is worth reading aloud: the words, without markup, code or web addresses. */
function speakable(text) {
  return String(text)
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " (link) ")
    .replace(/^[#>\-*\s]+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------- thread
const thread = $("thread");
const msgs = $("msgs");
const nearBottom = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 140;
function toBottom(force) {
  if (force || nearBottom()) thread.scrollTop = thread.scrollHeight;
}
thread.addEventListener("scroll", () => { $("jump").hidden = nearBottom(); });
$("jump").addEventListener("click", () => thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" }));

function showHello(show) {
  $("hello").classList.toggle("is-gone", !show);
}

/** A message's time, small: "6:42 PM". `null`: unknown (an old message), so none is shown. */
function clockOf(at) {
  if (at === null) return "";
  const d = at ? new Date(at) : new Date();
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
function addUser(text, images, at) {
  showHello(false);
  const m = el("div", "msg me");
  const b = el("div", "bubble");
  for (const img of images || []) {
    const i = el("img");
    i.src = "data:" + img.mediaType + ";base64," + img.data;
    i.alt = "Attached picture";
    b.appendChild(i);
  }
  const words = b.appendChild(document.createTextNode(text));
  const ts = clockOf(at);
  if (ts) b.appendChild(el("span", "ts", ts)); // bottom right of the message
  m.appendChild(b);
  msgs.appendChild(m);
  toBottom(true);
  return words;
}
/** IMPEX says something by itself, without a task: about his safeword (ADR-0404), for example. */
function addNote(text) {
  addAssistant({ working: false }).finish({ text }, { instant: true });
}

// ---------------------------------------------------------------- reactions (ADR-0052)
// Hold a message (or right-click it) to react with an emoji, like in Messages. IMPEX is told with your next message.
const REACTIONS = ["❤️", "👍", "👎", "😂", "‼️", "❓"];
function setReaction(m, emoji, who) {
  let r = m.querySelector(".react-badge." + who);
  if (!emoji) { if (r) r.remove(); return; }
  if (!r) { r = el("span", "react-badge " + who); m.appendChild(r); }
  r.textContent = emoji;
}
function reactPicker(m) {
  document.querySelector(".react-pick")?.remove();
  const bar = el("div", "react-pick");
  const current = m.querySelector(".react-badge.me")?.textContent;
  for (const e of REACTIONS) {
    const b = el("button", e === current ? "on" : "", e);
    b.type = "button";
    b.onclick = (ev) => {
      ev.stopPropagation();
      bar.remove();
      const off = e === current;
      setReaction(m, off ? "" : e, "me");
      if (!off && S.session) api("/v1/react", { session: S.session, emoji: e, snippet: (m.querySelector(".text, .bubble") || m).innerText.slice(0, 160) }).catch(() => {});
      if (navigator.vibrate) navigator.vibrate(10);
    };
    bar.appendChild(b);
  }
  m.appendChild(bar);
  setTimeout(() => addEventListener("pointerdown", function away(ev) { if (!bar.contains(ev.target)) { bar.remove(); removeEventListener("pointerdown", away); } }), 0);
}
(() => {
  msgs.addEventListener("click", async (e) => {
    const link = e.target.closest("a[data-artifact]");
    if (!link) return;
    e.preventDefault();
    const route = new URL(link.href);
    if (route.origin !== location.origin || !/^\/v1\/artifacts\/[a-f0-9-]{36}$/.test(route.pathname)) return;
    try {
      const response = await fetch(route.pathname, { headers: { authorization: "Bearer " + token }, cache: "no-store", redirect: "error" });
      if (!response.ok) throw new Error("Download failed (HTTP " + response.status + ").");
      const url = URL.createObjectURL(await response.blob());
      const button = document.createElement("a");
      button.href = url;
      const says = response.headers.get("content-disposition") ?? "";
      const full = /filename\*=UTF-8''(\S+)/.exec(says)?.[1];
      button.download = full ? decodeURIComponent(full) : /filename="([^"]+)"/.exec(says)?.[1] || "impex-download";
      document.body.appendChild(button);
      button.click();
      button.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      toast(error.message || "Download failed.");
    }
  });
  let timer, start;
  msgs.addEventListener("pointerdown", (e) => {
    const m = e.target.closest(".msg");
    if (!m || e.target.closest(".react-pick, button, a")) return;
    start = [e.clientX, e.clientY];
    timer = setTimeout(() => { if (navigator.vibrate) navigator.vibrate(15); reactPicker(m); }, 450);
  });
  const cancel = (e) => { if (timer && (!start || e.type !== "pointermove" || Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 10)) { clearTimeout(timer); timer = null; } };
  for (const ev of ["pointerup", "pointercancel", "pointermove"]) msgs.addEventListener(ev, cancel);
  // With words picked, or on a code block, the right click belongs to Copy (E-2945); otherwise it opens the reactions.
  const picked = () => { const sel = getSelection(); return Boolean(sel && !sel.isCollapsed && String(sel).trim()); };
  msgs.addEventListener("contextmenu", (e) => { const m = e.target.closest(".msg"); if (m && !e.target.closest("a") && !picked()) { e.preventDefault(); reactPicker(m); } });
})();

/** An IMPEX message: first a live view of the work (plan, steps), then the answer typed out. */
function addAssistant(opts = {}) {
  showHello(false);
  const m = el("div", "msg it");
  const orb = el("span", "orb orb-sm");
  const body = el("div", "body");
  m.append(orb, body);
  if (opts.tag) body.appendChild(el("div", "tag", opts.tag));
  const work = el("div", "work");
  const label = el("span", "thought-status");
  label.setAttribute("role", "status");
  label.setAttribute("aria-label", "IMPEX is thinking");
  const wait = el("span", "", "");
  work.append(label, wait);
  const plan = el("div", "plan");
  plan.hidden = true;
  const trace = el("details", "trace");
  trace.open = true;
  trace.hidden = true;
  const summary = el("summary", "", "");
  const steps = el("div", "steps");
  trace.append(summary, steps);
  const text = el("div", "md");
  body.append(work, plan, trace, text);
  msgs.appendChild(m);
  const stopOrbit = opts.working !== false ? animateThoughtOrbit(label) : null;
  if (opts.working !== false) orb.classList.add("is-busy");
  else work.hidden = true;
  toBottom(true);
  let count = 0;
  let waitOver;

  const api_ = {
    el: m,
    step(s) {
      count++;
      wait.textContent = "";
      trace.hidden = false;
      const row = el("div", "step " + (s.ok ? "ok" : "bad"));
      const arg = typeof s.input === "object" && s.input ? JSON.stringify(s.input) : String(s.input ?? "");
      row.append(el("span", "mark", s.denied ? "–" : s.ok ? "✓" : "✗"), el("span", "what", s.tool), el("span", "arg", clip(arg === "{}" ? "" : arg, 140)));
      if (!s.ok && s.output) row.title = s.output;
      steps.appendChild(row);
      label.setAttribute("aria-label", "IMPEX is working");
      summary.textContent = count + (count === 1 ? " step" : " steps");
      toBottom();
    },
    plan(p) {
      wait.textContent = "";
      plan.hidden = false;
      plan.textContent = "";
      if (p.goal) plan.appendChild(el("div", "goal", p.goal));
      if (p.approach) plan.appendChild(el("div", "how", p.approach));
      for (const st of p.steps) {
        const row = el("div", "plan-step " + st.status);
        const mark = st.status === "done" ? "✓" : st.status === "failed" ? "!" : st.status === "skipped" ? "–" : "";
        const t = el("div");
        t.appendChild(el("div", "", st.title));
        if (st.note) t.appendChild(el("div", "note", st.note));
        row.append(el("span", "box", mark), t);
        plan.appendChild(row);
      }
      label.setAttribute("aria-label", "IMPEX is working");
      toBottom();
    },
    wait(provider, ms) {
      const s = Math.ceil(ms / 1000);
      wait.textContent = " · " + provider + " is busy, waiting " + (s < 120 ? s + "s" : s < 7200 ? Math.ceil(s / 60) + " min" : Math.round(s / 3600) + " h");
      clearTimeout(waitOver);
      waitOver = setTimeout(() => { wait.textContent = ""; }, ms);
    },
    async finish(reply, o = {}) {
      orb.classList.remove("is-busy");
      stopOrbit?.();
      work.remove();
      trace.open = false;
      const full = reply.text || "(no reply)";
      if (o.spoken) {
        await say(reply.text, (caption) => {
          text.textContent = caption;
          if (m.isConnected) toBottom();
        });
        if (text.textContent) text.innerHTML = md(full);
        else {
          const reveal = el("button", "btn sm", "Show reply");
          reveal.type = "button";
          reveal.onclick = () => {
            text.innerHTML = md(full);
            if (m.isConnected) toBottom();
          };
          text.replaceChildren(reveal);
        }
      } else if (o.instant) text.innerHTML = md(full);
      else await typeOut(text, full);
      for (const n of reply.notices || []) body.appendChild(el("div", "notice", n));
      const meta = el("div", "meta");
      const bits = [];
      if (reply.model) bits.push(reply.model);
      if (reply.steps && reply.steps.length) bits.push(reply.steps.length + (reply.steps.length === 1 ? " step" : " steps"));
      if (typeof reply.costUsd === "number") bits.push(reply.costUsd ? "$" + reply.costUsd.toFixed(4) : "free");
      if (typeof reply.latencyMs === "number") bits.push((reply.latencyMs / 1000).toFixed(1) + "s");
      bits.push(clockOf(o.at)); // a reopened conversation shows when the answer was sent, not when it was opened
      meta.appendChild(el("span", "", bits.join(" · ")));
      meta.appendChild(el("span", "sep"));
      meta.appendChild(iconButton("Copy", "M8 8h11v11H8zM5 16V5h11", async () => {
        try { await navigator.clipboard.writeText(full); toast("Copied"); } catch { toast("Could not copy"); }
      }));
      meta.appendChild(iconButton("Read aloud", "M5 10v4h3l4 4V6L8 10zM16 9a4 4 0 0 1 0 6", () => say(full)));
      body.appendChild(meta);
      // No "Continue" button (Michael, 2026-11-21): IMPEX keeps going by itself; only the per-task money limit on a
      // paid model can stop it, and its reply says so.
      if (m.isConnected) toBottom();
    },
    fail(message) {
      orb.classList.remove("is-busy");
      stopOrbit?.();
      work.remove();
      trace.open = false;
      body.appendChild(el("div", "err", message));
      toBottom();
    },
  };
  return api_;
}

function iconButton(title, path, onClick) {
  const b = el("button", "icon-btn");
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
  b.onclick = onClick;
  return b;
}

/** Type the answer out quickly: long answers take about a second and a half, short ones a blink. */
async function typeOut(node, full) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || full.length < 12) {
    node.innerHTML = md(full);
    return;
  }
  const per = Math.max(3, Math.ceil(full.length / 85));
  node.classList.add("caret");
  for (let n = per; n < full.length; n += per) {
    node.innerHTML = md(full.slice(0, n));
    toBottom();
    await new Promise((r) => requestAnimationFrame(r));
  }
  node.classList.remove("caret");
  node.innerHTML = md(full);
}

msgs.addEventListener("click", async (e) => {
  const b = e.target.closest(".copy");
  if (!b) return;
  try {
    await navigator.clipboard.writeText(b.parentElement.querySelector("code").textContent);
    b.textContent = "Copied";
    setTimeout(() => { b.textContent = "Copy"; }, 1400);
  } catch { /* clipboard blocked */ }
});

// ---------------------------------------------------------------- sending
function updateQueueBadge() {
  const badge = $("queue-badge");
  if (!badge) return;
  if (S.msgQueue.length > 0) {
    badge.innerHTML = "";
    badge.hidden = false;
    S.msgQueue.forEach((item, idx) => {
      const pill = document.createElement("div");
      pill.className = "queue-pill";
      pill.textContent = `${idx + 1}. ${item.text}`;
      badge.appendChild(pill);
    });
    const clearBtn = document.createElement("div");
    clearBtn.className = "queue-clear";
    clearBtn.textContent = "Clear queue";
    clearBtn.onclick = () => {
      S.msgQueue = [];
      updateQueueBadge();
    };
    badge.appendChild(clearBtn);
  } else {
    badge.innerHTML = "";
    badge.hidden = true;
  }
}

function setBusy(on) {
  const wasBusy = S.busy;
  S.busy = on;
  document.body.classList.toggle("is-busy", on);
  syncComposer();
  $("send").title = on ? "Stop" : "Send";
  $("send").setAttribute("aria-label", on ? "Stop" : "Send");
  topSub();
  // The current one is done: the next queued message goes, once the finished one has fully wrapped up (a spoken
  // request removes its own bubbles from the chat, and must not take a typed one with them).
  if (wasBusy && !on && S.msgQueue.length > 0) {
    setTimeout(() => {
      if (S.busy || !S.msgQueue.length) return; // something else started first; this goes when it ends
      const next = S.msgQueue.shift();
      updateQueueBadge();
      sendMessage(next.text, next.opts);
    }, 0);
  }
}

/** After a dropped connection: wait until IMPEX is done with this conversation, then take its last answer. */
// Back from another app or a locked screen: a reply stream that went silent is checked at once.
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.busy && S.kick) S.kick(); });

async function recoverReply(session, text, signal) {
  for (let i = 0; i < 1200 && !signal.aborted; i++) {
    try {
      const s = await api("/v1/sessions/" + session);
      if (!s.busy) {
        const msgs = s.messages || [];
        const mine = msgs.map((m) => m.role === "user" && m.text.trim() === text.trim()).lastIndexOf(true);
        const answer = mine >= 0 ? msgs.slice(mine + 1).filter((m) => m.role === "assistant").pop() : undefined;
        if (answer) return { text: answer.text, notices: [] };
        if (i > 3) throw new Error("IMPEX stopped before it answered. Send it again.");
      }
    } catch (e) {
      if (e.message && e.message.startsWith("IMPEX stopped")) throw e;
    }
    await new Promise((r) => setTimeout(r, document.hidden ? 5000 : 2000));
  }
  throw new Error("Stopped.");
}

async function sendMessage(text, opts = {}) {
  if (S.busy || !token) return;
  const images = opts.images || S.images.splice(0); // a queued message keeps its own pictures
  renderShots();
  setBusy(true);
  const words = opts.hidden ? null : addUser(text, images);
  const view = addAssistant();
  const ac = new AbortController();
  S.abort = ac;
  let reply;
  let voiceReply;
  try {
    const run = async (session) => {
      const res = await askImpex("/v1/messages", {
        method: "POST",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ text, interactive: true, stream: true, ...(session ? { session } : {}), ...(images.length ? { images } : {}), ...(opts.spoken ? { spoken: true } : {}), ultracode: S.ultracode, deepcode: S.deepcode }),
        signal: ac.signal,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw Object.assign(new Error(data.error || "HTTP " + res.status), { status: res.status });
      }
      // New chat is listable on the server the moment it's sent: put it in the sidebar at once
      if (!session) loadChats();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        let dog;
        const quiet = new Promise((_, reject) => { const lost = () => reject(Object.assign(new Error("quiet"), { lost: true })); S.kick = () => { if (Date.now() - S.lastByte > 20000) lost(); }; dog = setTimeout(lost, 40000); });
        let got;
        try { got = await Promise.race([reader.read(), quiet]); } catch (err) { reader.cancel().catch(() => {}); throw Object.assign(err, { lost: true }); } finally { clearTimeout(dog); }
        S.lastByte = Date.now();
        const { done, value } = got;
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === "session") { S.session = ev.session; store.set("impex.session", S.session); loadChats(); }
          // His safeword was in it (ADR-0404): from here on this window only knows what is left of the message.
          else if (ev.type === "heard") { text = ev.text; if (words) words.data = text; refreshState(); }
          else if (ev.type === "step") view.step(ev.step);
          else if (ev.type === "plan") view.plan(ev.plan);
          else if (ev.type === "wait") view.wait(ev.provider, ev.ms);
          else if (ev.type === "reply") reply = ev.reply;
          else if (ev.type === "error") throw Object.assign(new Error(ev.error), { kind: ev.kind, attempts: ev.attempts });
        }
      }
    };
    try {
      await run(S.session);
    } catch (e) {
      if (e.status === 404 && S.session) {
        S.session = null; // the saved conversation is gone: start a new one
        await run(null);
      } else if (!ac.signal.aborted && S.session && !e.status && (e.lost || e instanceof TypeError)) {
        // The connection broke (the phone slept, the network changed): IMPEX kept working. Fetch the answer.
        reply = await recoverReply(S.session, text, ac.signal);
      } else throw e;
    }
    if (!reply) throw new Error("The connection to IMPEX ended before it answered.");
    // Messages he wrote after the task's last step: they go next, as messages of their own (ADR-0095).
    if (Array.isArray(reply.unanswered) && reply.unanswered.length) {
      S.msgQueue.unshift(...reply.unanswered.map((t) => ({ text: String(t), opts: { hidden: true } })));
      updateQueueBadge();
    }
    // IMPEX reacted to Michael's message: show it on his bubble, not as text.
    const rt = /^\s*\[react:([^\]]{1,8})\]\s*/.exec(reply.text || "");
    if (rt) { reply = { ...reply, text: reply.text.slice(rt[0].length) }; const mine = [...msgs.querySelectorAll(".msg.me")].pop(); if (mine) setReaction(mine, rt[1], "it"); }
    if (!opts.silent && opts.spoken) voiceReply = view.finish(reply, { spoken: true });
    // Without a conversation it was dealt with at once (his safeword, ADR-0404): nothing to type out, he may be typing already.
    else await view.finish(reply, { instant: !S.session });
    if (document.hidden && !opts.hidden) notifyLocal("IMPEX replied", reply.text);
  } catch (e) {
    if (ac.signal.aborted) view.fail("Stopped.");
    else if (e.status === 401) view.fail("Not signed in. Close this window and open IMPEX from its desktop icon.");
    else {
      const tried = (e.attempts || []).filter((a) => a.outcome !== "ok").map((a) => "  " + a.provider + " (" + a.model + "): " + (a.detail || a.errorKind || a.outcome)).join("\n");
      view.fail(e.message + (tried ? "\n" + tried : ""));
      if (e.status === 409 && !box.value) { box.value = text; grow(); } // one more Enter sends it
    }
  } finally {
    S.abort = null;
    setBusy(false);
    if (!phoneLayout.matches) $("box").focus();
    loadChats();
    refreshState();
    // Reflection runs after the reply: look for what it learned now and a little later.
    showProposals();
    setTimeout(showProposals, 20000);
    setTimeout(showProposals, 90000);
  }
  await voiceReply;
}

const box = $("box");
function syncComposer() {
  const hasContent = Boolean(box.value.trim() || S.images.length);
  $("form").classList.toggle("has-text", hasContent);
  $("send").disabled = !hasContent && !S.busy;
}
function grow() {
  const followLatest = $("app").classList.contains("typing-on-phone") && nearBottom();
  syncComposer();
  box.style.height = "auto";
  box.style.height = Math.min(box.scrollHeight, 220) + "px";
  if (followLatest) toBottom(true);
}
box.addEventListener("input", grow);

// On iPhone the keyboard shrinks the visual viewport while the layout viewport stays tall.
const chatViewport = window.visualViewport;
const phoneLayout = matchMedia("(max-width: 760px), (max-width: 1024px) and (max-height: 500px) and (pointer: coarse)");
function fitChatWhileTyping() {
  const app = $("app");
  if (document.activeElement !== box || !phoneLayout.matches || !chatViewport || chatViewport.scale !== 1
    || document.documentElement.clientHeight - chatViewport.height < 100) {
    app.classList.remove("typing-on-phone");
    return;
  }
  const followLatest = nearBottom();
  app.style.setProperty("--typing-height", chatViewport.height + "px");
  app.style.setProperty("--typing-top", chatViewport.pageTop + "px");
  app.classList.add("typing-on-phone");
  if (followLatest) toBottom(true);
}
// Keep the keyboard layout stable through the tap that activates Send or Menu.
$("form").addEventListener("mousedown", (event) => {
  if ($("app").classList.contains("typing-on-phone") && event.target.closest("button")) event.preventDefault();
});
box.addEventListener("focus", fitChatWhileTyping);
box.addEventListener("blur", () => $("app").classList.remove("typing-on-phone"));
chatViewport?.addEventListener("resize", fitChatWhileTyping);
chatViewport?.addEventListener("scroll", fitChatWhileTyping);


// Dictation: text that arrives all at once (Wispr Flow pastes what you said; Windows voice typing inserts whole
// phrases) lands in the message box wherever the focus is and, when Michael switched that on, is sent after a short pause.
let dictation = 0;
function dictated() {
  clearTimeout(dictation);
  if (!S.info || !S.info.settings.dictationSend) return;
  dictation = setTimeout(() => { if (!S.busy && box.value.trim() && S.view === "chat") $("form").requestSubmit(); }, 1600);
}
box.addEventListener("input", (e) => {
  const burst = e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop" || (typeof e.data === "string" && e.data.length > 6);
  if (burst) dictated();
  else clearTimeout(dictation); // typing by hand: Michael sends it himself
});
document.addEventListener("paste", (e) => {
  const t = e.target;
  if (S.view !== "chat" || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) return;
  const text = e.clipboardData ? e.clipboardData.getData("text") : "";
  if (!text) return;
  e.preventDefault();
  box.focus();
  box.setRangeText(text, box.selectionStart, box.selectionEnd, "end");
  grow();
  dictated();
});
window.addEventListener("focus", () => {
  if (token && S.view === "chat" && document.activeElement === document.body && !document.querySelector(".login")) {
    box.focus({ preventScroll: true });
  }
});
box.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  // Shift+Enter = newline (do nothing, let default behavior)
  if (e.shiftKey) return;
  // Ctrl/Cmd+Enter = queue message
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    S.queueNext = true;
    $("form").requestSubmit();
    return;
  }
  // Enter alone = send immediately
  e.preventDefault();
  $("form").requestSubmit();
});
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const queue = S.queueNext; // Ctrl/Cmd+Enter: line it up behind what IMPEX is doing now
  S.queueNext = false;
  const typed = box.value.trim();
  // While IMPEX works, Enter with a typed message adds it to the running task (ADR-0095). The send button stays Stop.
  if (S.busy && !queue && !e.submitter && typed && !S.images.length && S.session) {
    box.value = "";
    grow();
    const words = addUser(typed, []);
    const later = (left) => {
      if (!S.busy) return sendMessage(left, { hidden: true }); // the task ended while this was on its way
      S.msgQueue.push({ text: left, opts: { hidden: true } });
      updateQueueBadge();
    };
    const again = (e) => { if (e.status !== 409) return later(typed); toast(e.message, 8000); if (!box.value) { box.value = typed; grow(); } }; // it arrived while IMPEX typed on this PC itself
    api("/v1/steer", { session: S.session, text: typed }).then((r) => {
      if (r && r.shown) words.data = r.shown; // his safeword was in it (ADR-0404)
      if (r && r.note) { addNote(r.note); refreshState(); }
      if (!r || !r.steered) later((r && r.text) || typed);
    }, again);
    return;
  }
  // While IMPEX works the send button is Stop, even with an empty box (the box keeps what he typed).
  if (S.busy && !queue) { if (S.abort) (S.abort.abort(), S.session && api("/v1/stop", { session: S.session }).catch(() => {})); return; }
  const text = typed;
  if (!text && !S.images.length) return;
  box.value = "";
  grow();
  if (queue && S.busy) {
    S.msgQueue.push({ text: text || "What is in this picture?", opts: { images: S.images.splice(0) } });
    renderShots();
    updateQueueBadge(); // it goes by itself when the current one is done
    return;
  }
  sendMessage(text || "What is in this picture?");
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !$("menu-sheet").hidden) return;
  if (V.listening) V.listening.abort();
  else if (S.busy && S.abort) (S.abort.abort(), S.session && api("/v1/stop", { session: S.session }).catch(() => {}));
  stopSpeaking();
});

// ---------------------------------------------------------------- pictures
function renderShots() {
  const shots = $("shots");
  const count = $("attach-count");
  const total = S.images.length;
  shots.textContent = "";
  shots.hidden = count.hidden = total === 0;
  count.textContent = String(total);
  $("attach").setAttribute("aria-label", total ? `Attach images (${total} attached)` : "Attach images");
  syncComposer();
  S.images.forEach((img, i) => {
    const s = el("div", "shot");
    const im = el("img");
    im.src = "data:" + img.mediaType + ";base64," + img.data;
    im.alt = "Picture to send";
    const x = el("button", "", "×");
    x.type = "button";
    x.setAttribute("aria-label", `Remove image ${i + 1}`);
    x.onclick = () => {
      S.images.splice(i, 1);
      renderShots();
      const next = shots.querySelectorAll("button")[Math.min(i, S.images.length - 1)];
      (next || $("attach")).focus();
    };
    s.append(im, x);
    shots.appendChild(s);
  });
  $("hint").textContent = S.images.length && S.info && !S.info.vision ? "The model answering right now cannot see pictures" : "";
}

/** Shrink a picture to what a model can use (long edge 1568 px) and keep it as JPEG. */
function addPicture(file) {
  if (!file || !file.type.startsWith("image/") || S.images.length >= 4) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    if (S.images.length >= 4) return;
    const k = Math.min(1, 1568 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    S.images.push({ mediaType: "image/jpeg", data: c.toDataURL("image/jpeg", 0.85).split(",")[1] });
    renderShots();
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}
$("attach").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", (e) => { for (const f of e.target.files) addPicture(f); e.target.value = ""; });
box.addEventListener("paste", (e) => { for (const item of e.clipboardData?.items || []) if (item.type.startsWith("image/")) addPicture(item.getAsFile()); });
const form = $("form");
form.addEventListener("dragover", (e) => {
  e.preventDefault();
  if (e.dataTransfer.types.includes("Files")) form.classList.add("is-drop");
});
form.addEventListener("dragleave", (e) => { if (!form.contains(e.relatedTarget)) form.classList.remove("is-drop"); });
form.addEventListener("drop", (e) => { e.preventDefault(); form.classList.remove("is-drop"); for (const f of e.dataTransfer.files) addPicture(f); });

// ---------------------------------------------------------------- approvals, proposals, inbox
function approvalCard(p) {
  const card = el("div", "card ask");
  card.appendChild(el("h4", "", p.say.head));
  if (p.say.why) card.appendChild(el("p", "why", p.say.why));
  if (p.say.details) card.appendChild(el("pre", "", p.say.details));
  if (p.say.context) card.appendChild(el("p", "why", p.say.context));
  const row = el("div", "row");
  const answer = async (approve, extra, said) => {
    row.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    try { await api("/v1/approvals", { id: p.id, approve, ...extra }); }
    catch (e) { if (e.status === 403 || e.status === 409) said = e.message; /* else: already answered or timed out */ }
    S.cards.delete(p.id);
    card.replaceChildren(el("div", "why", said));
    setTimeout(() => card.remove(), 2600);
  };
  const add = (label, cls, fn) => {
    const b = el("button", "btn " + cls, label);
    b.type = "button";
    b.onclick = fn;
    row.appendChild(b);
  };
  add("Allow", "go", () => answer(true, {}, "Allowed."));
  add("Always allow this kind of step in this task", "", () => answer(true, { remember: true }, "Allowed, and every step of this kind in this task."));
  add("Allow everything in this task", "", () => answer(true, { all: true }, "Allowed, with everything else in this task."));
  add("Deny", "no", () => answer(false, {}, "Denied."));
  card.appendChild(row);
  showHello(false);
  msgs.appendChild(card);
  toBottom(true);
  if (document.hidden) toast("IMPEX is waiting for your approval");
  return card;
}

async function pollApprovals() {
  for (;;) {
    if (token) {
      try {
        const { pending } = await api("/v1/approvals");
        const ids = new Set(pending.map((p) => p.id));
        for (const p of pending) if (!S.cards.has(p.id)) S.cards.set(p.id, approvalCard(p));
        for (const [id, card] of S.cards) if (!ids.has(id)) { card.remove(); S.cards.delete(id); }
      } catch { /* IMPEX is restarting */ }
    }
    await sleep(S.busy ? 900 : 3000);
  }
}

async function showProposals() {
  let list = [];
  try { list = (await api("/v1/proposals")).proposals; } catch { return; }
  for (const p of list) {
    if (S.proposals.has(p.id)) continue;
    S.proposals.add(p.id);
    const lesson = p.kind === "lesson";
    const card = el("div", "card");
    card.appendChild(el("h4", "", lesson ? "IMPEX learned a lesson" : "IMPEX learned a procedure it could reuse: " + p.name));
    card.appendChild(el("p", "why", lesson ? "When " + p.description : p.description));
    card.appendChild(el("pre", "", p.steps));
    const row = el("div", "row");
    const decide = async (accept) => {
      try { await api("/v1/proposals", { id: p.id, accept }); } catch { /* gone */ }
      card.replaceChildren(el("div", "why", (accept ? "Saved: " : "Discarded: ") + (lesson ? "the lesson" : p.name)));
      setTimeout(() => card.remove(), 2600);
    };
    const keep = el("button", "btn go", lesson ? "Keep the lesson" : "Save as a skill");
    keep.type = "button";
    keep.onclick = () => decide(true);
    const drop = el("button", "btn", "Discard");
    drop.type = "button";
    drop.onclick = () => decide(false);
    row.append(keep, drop);
    card.appendChild(row);
    msgs.appendChild(card);
    toBottom();
  }
}

async function pollInbox() {
  for (;;) {
    if (token) {
      try {
        const first = store.get("impex.inbox") === null;
        const { items, latest } = await api("/v1/inbox?after=" + S.inboxSeen);
        if (latest < S.inboxSeen) S.inboxSeen = 0; // a fresh data folder
        if (first) {
          S.inboxSeen = Math.max(S.inboxSeen, latest || 0, ...items.map((i) => i.id));
          store.set("impex.inbox", String(S.inboxSeen));
          await sleep(4000);
          continue;
        }
        for (const item of items.slice(-3)) {
          S.inboxSeen = Math.max(S.inboxSeen, item.id);
          const view = addAssistant({ working: false, tag: item.title || (item.kind === "alert" ? "Alert from IMPEX" : "IMPEX, on its own") });
          await view.finish({ text: item.text }, { instant: false });
          if (item.session) {
            // Typed below, an answer would go to whatever chat is open, which knows nothing of this job (E-125).
            const answer = el("button", "btn sm", "Answer");
            answer.type = "button";
            answer.title = "Open this job's own chat beside this one";
            answer.onclick = () => SC.openSession(item.session, item.title);
            view.el.querySelector(".meta").before(answer);
          }
          if (S.view !== "chat" || document.hidden) toast(clip((item.title ? item.title + ": " : "") + item.text.replace(/\s+/g, " "), 120), 6000);
        }
        for (const item of items) S.inboxSeen = Math.max(S.inboxSeen, item.id);
        store.set("impex.inbox", String(S.inboxSeen));
      } catch { /* IMPEX is restarting */ }
    }
    await sleep(4000);
  }
}

// ---------------------------------------------------------------- chats, state
// Conversations are threads (ADR-0095): search them, show the archived ones, and rename, fork, archive or delete one.
let chatQuery = "";
let chatArchived = false;
let chatDeleted = false;
let chatLimit = 60;
function chatTools() {
  if ($("chat-search")) return;
  const wrap = el("div", "chat-tools");
  const input = el("input", "chat-search");
  input.id = "chat-search";
  input.type = "search";
  input.placeholder = "Search chats";
  input.setAttribute("aria-label", "Search conversations");
  let t;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => { chatQuery = input.value.trim(); loadChats(); }, 250); };
  const arch = el("button", "chat-archived", "Archived");
  arch.type = "button";
  arch.setAttribute("aria-pressed", "false");
  const gone = el("button", "chat-archived", "Deleted");
  gone.type = "button";
  gone.setAttribute("aria-pressed", "false");
  const press = () => { arch.setAttribute("aria-pressed", String(chatArchived)); gone.setAttribute("aria-pressed", String(chatDeleted)); chatLimit = 60; loadChats(); };
  arch.onclick = () => { chatArchived = !chatArchived; chatDeleted = false; press(); };
  gone.onclick = () => { chatDeleted = !chatDeleted; chatArchived = false; press(); };
  wrap.append(input, arch, gone);
  $("chats").before(wrap);
}
function closeChatMenu() { const m = $("chat-menu"); if (m) m.remove(); }
document.addEventListener("click", (e) => { if (!e.target.closest || !e.target.closest("#chat-menu")) closeChatMenu(); });
function chatMenu(s, x, y) {
  closeChatMenu();
  const menu = el("div", "chat-menu");
  menu.id = "chat-menu";
  menu.setAttribute("role", "menu");
  const act = async (action, body = {}) => {
    closeChatMenu();
    try {
      const r = await api("/v1/sessions/" + encodeURIComponent(s.id), { action, ...body });
      if (action === "fork" && r.session) await openChat(r.session, r.title);
      if (action === "delete" && s.id === S.session) { S.session = null; store.set("impex.session", ""); msgs.textContent = ""; showHello(true); }
      if (action === "delete" && r.key) toast("Chat deleted", 10000, ["Undo", () => restoreChat(r.key)]);
      loadChats();
    } catch (err) { toast(err.message || "That did not work"); }
  };
  const items = [
    ["Rename", () => { const t = prompt("New name for this chat", s.title || ""); if (t && t.trim()) act("rename", { title: t.trim() }); }],
    ["Fork", () => act("fork")],
    [s.archived ? "Bring back" : "Archive", () => act(s.archived ? "unarchive" : "archive")],
    ["Delete", () => { if (confirm("Delete “" + (s.title || "this chat") + "”? “Deleted” above the list shows it, and it can come back.")) act("delete"); }],
  ];
  for (const [label, fn] of items) {
    const b = el("button", "chat-menu-item", label);
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  menu.style.left = Math.min(x, window.innerWidth - 180) + "px";
  menu.style.top = Math.min(y, window.innerHeight - 180) + "px";
  menu.querySelector("button").focus();
}

async function restoreChat(key) {
  try {
    const r = await api("/v1/sessions/deleted", { action: "restore", key });
    toast("“" + r.title + "” is back");
    chatDeleted = false;
    document.querySelectorAll(".chat-archived").forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === "Archived" && chatArchived)));
    loadChats();
  } catch (err) { toast(err.message || "That did not work"); }
}
async function showDeleted() {
  let list;
  try { list = (await api("/v1/sessions/deleted")).sessions; } catch { return; }
  if (!chatDeleted) return;
  const box_ = $("chats"), want = chatQuery.toLowerCase(), found = list.filter((s) => s.title.toLowerCase().includes(want));
  box_.textContent = "";
  for (const s of found) {
    const row = el("div", "chat-row"), name = el("span", "chat-link", s.title), back = el("button", "chat-archived", "Restore");
    name.title = s.title + "\nDeleted " + when(s.deletedAt) + ", " + s.messages + " messages";
    back.type = "button";
    back.setAttribute("aria-label", "Restore " + s.title);
    back.onclick = () => restoreChat(s.key);
    row.append(name, back);
    box_.appendChild(row);
  }
  if (!found.length) box_.appendChild(el("div", "chat-none", want ? "No deleted chat with that name." : "No deleted chats."));
}

async function loadChats() {
  let list = [], older = false;
  chatTools();
  if (chatDeleted) return showDeleted();
  const query = "?limit=" + chatLimit + (chatQuery ? "&q=" + encodeURIComponent(chatQuery) : chatArchived ? "&archived=1" : "");
  try { ({ sessions: list, more: older } = await api("/v1/sessions" + query)); } catch { return; }
  if (chatDeleted) return;
  const box_ = $("chats");
  const scrollTop = box_.scrollTop;
  box_.textContent = "";
  for (const s of list) {
    const active = s.id === S.session;
    const title = s.title || "Untitled";
    const row = el("div", "chat-row" + (active ? " is-on" : ""));
    const b = el("button", "chat-link", title);
    b.type = "button";
    b.title = title;
    if (active) b.setAttribute("aria-current", "true");
    b.onclick = () => openChat(s.id, s.title);
    const side = el("button", "chat-side");
    side.type = "button";
    side.title = "Open as a side chat";
    side.setAttribute("aria-label", `Open ${title} as a side chat`);
    side.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M14 4v16m2-8h3m-1.5-1.5v3"/></svg>';
    side.onclick = () => SC.openSession?.(s.id, s.title);
    const more = el("button", "chat-more", "⋯");
    more.type = "button";
    more.title = "Rename, fork, archive or delete";
    more.setAttribute("aria-label", `More for ${title}`);
    more.onclick = (e) => { e.stopPropagation(); const r = more.getBoundingClientRect(); chatMenu(s, r.left, r.bottom); };
    row.oncontextmenu = (e) => { e.preventDefault(); chatMenu(s, e.clientX, e.clientY); };
    if (s.snippet) b.title = title + "\n" + s.snippet;
    row.append(b, side, more);
    box_.appendChild(row);
  }
  if (older) {
    const b = el("button", "chat-archived chat-older", "Show older chats");
    b.type = "button";
    b.onclick = () => { chatLimit = Math.min(5000, chatLimit + 60); b.disabled = true; loadChats(); };
    box_.appendChild(b);
  }
  box_.scrollTop = scrollTop;
  const mine = list.find((s) => s.id === S.session);
  $("title").textContent = mine ? mine.title : "";
}

async function openChat(id, title) {
  if (S.busy) { toast("IMPEX is still answering. Stop it first, or wait for it to finish."); return; }
  show("chat");
  try {
    const data = await api("/v1/sessions/" + encodeURIComponent(id));
    S.session = id;
    store.set("impex.session", id);
    msgs.textContent = "";
    S.cards.clear();
    showHello(data.messages.length === 0);
    for (const m of data.messages) {
      if (m.role === "user") addUser(m.text, undefined, m.at || null);
      else await addAssistant({ working: false }).finish({ text: m.text }, { instant: true, at: m.at || null });
    }
    $("title").textContent = title || "";
    toBottom(true);
    loadChats();
  } catch (e) {
    toast(e.status === 422 ? e.message : "That conversation could not be opened", e.status === 422 ? 15000 : 3200);
  }
}

function newChat() {
  if (S.busy) { toast("IMPEX is still answering. Stop it first, or wait for it to finish."); return; }
  S.session = null;
  store.set("impex.session", null);
  msgs.textContent = "";
  S.cards.clear();
  showHello(true);
  $("title").textContent = "";
  show("chat");
  loadChats();
  box.focus({ preventScroll: true });
}

const AUTONOMY = {
  ask: ["Asks first", "IMPEX asks before anything that changes your PC, sends something or cannot be undone."],
  auto: ["Acts, asks after reading the web", "IMPEX acts without asking, until a task has read web pages, email or other outside text; from then on it asks."],
  full: ["Acts on your instructions", "IMPEX asks before making changes or taking sensitive actions after reading third-party content."],
};

// First run (ADR-0103): once per browser, say plainly when IMPEX is running without a key of its own and where to fix it.
let hintAsked = false;
async function firstRunHint() {
  if (hintAsked || store.get("impex.statusHint")) return;
  hintAsked = true;
  try {
    const r = await api("/v1/status");
    if (r.next && r.next.provider) {
      store.set("impex.statusHint", "1");
      toast("IMPEX is working on open endpoints without a key. For a reliable free brain, open Settings, Setup status: it takes two minutes.", 14000);
    }
  } catch { /* the hint is never in the way */ }
}

// In the desktop window: the keys that open Dive can belong to another program (ADR-0393). Said once for each choice of keys.
let diveAsked = false;
async function diveHint() {
  if (diveAsked || !desktopShell || !$("dive-btn")) return;
  diveAsked = true;
  await new Promise((r) => setTimeout(r, 15_000)); // the window tells IMPEX about its keys once IMPEX answers
  try {
    const it = (await api("/v1/status")).items.find((x) => x.id === "dive");
    if (it?.state !== "broken") return;
    $("dive-btn").title = `${it.title}. This button opens it.`;
    if (store.get("impex.diveHint") === it.title) return;
    store.set("impex.diveHint", it.title);
    toast(`${it.title}. The Dive button still opens it; choose other keys in its settings.`, 14000);
  } catch { /* the hint is never in the way */ }
}

async function refreshState() {
  if (!token) return;
  try {
    S.info = await api("/v1/state");
  } catch (e) {
    $("status-dot").className = "dot bad";
    $("status-text").textContent = e.status === 401 ? "Not signed in" : "IMPEX is not running";
    if (e.status === 401 && !document.querySelector(".login")) signInPage("Please sign in again.");
    return;
  }
  const i = S.info;
  firstRunHint();
  void diveHint();
  const up = i.providers.filter((p) => p.health === "ok");
  $("status-dot").className = "dot " + (up.length ? "ok" : "bad");
  const names = (up.length ? up : i.providers).map((p) => p.name).join(", ");
  // The model that answers next; it changes by itself as each one's allowance is used.
  $("status-text").textContent = i.current && up.length ? "On " + i.current.name + " · " + i.current.model.split("/").pop() : (up.length ? "Running on " : "Waiting for ") + names;
  $("status").title = "Ready: " + names + ". Click for every model and its usage.";
  const pill = $("autonomy");
  // His safeword (ADR-0404) shows for as long as it counts, and the line goes back by itself when the hour is over.
  const bare = i.guardrails === "off"; // his no-guardrails setting (ADR-0478)
  pill.textContent = i.fullAccess ? "until " + clockOf(i.fullAccess) : bare ? "No guardrails" : { ask: "Asks first", auto: "Auto", full: "Full access" }[i.autonomy];
  if (i.fullAccess) pill.prepend(el("span", "tool-label", "Safeword ")); // a narrow window shows only until when
  pill.title = i.fullAccess ? "Your safeword opened full access. Write “close full access” to end it now." : bare ? "You turned the guardrails off. Click to put them back on in Settings." : AUTONOMY[i.autonomy][1];
  pill.classList.toggle("is-full", i.autonomy === "full" || Boolean(i.fullAccess));
  pill.classList.toggle("is-open", Boolean(i.fullAccess));
  pill.hidden = false;
  syncModes();
  const notes = [];
  const phone = i.channels.filter((c) => c !== "desktop");
  if (phone.length) notes.push("reaches you on " + phone.join(", "));
  $("fine").textContent = notes.filter(Boolean).join(" · ");
  const badge = (id, n) => { $(id).hidden = !n; $(id).textContent = n; };
  badge("n-goals", i.counts.goals);
  badge("n-schedules", i.counts.schedules);
  badge("n-workflows", i.counts.workflows);
  badge("n-connections", i.counts.connections);
  badge("n-connectors", i.counts.connections);
  $("mic").hidden = !(i.voice.transcribe || "webkitSpeechRecognition" in window || "SpeechRecognition" in window);
  if (!$("chips").childElementCount) renderChips();
  applyTheme();
  return i;
}

function renderChips() {
  const i = S.info || {};
  const ideas = [
    ["Brief me on my day", "Brief me on my day."],
    ["What can you do?", "What can you do for me? Group it by kind and keep it short."],
    ["Research something", "Research this for me and compare the options: "],
    ["Remind me…", "Remind me to "],
  ];
  if (i.pcControl) ideas.push(["Find a file on my PC", "Find the file on my PC about "]);
  ideas.push(["Connect a service", "Which services can you connect to? Connect to "]);
  if (i.selfImprove) ideas.push(["Improve yourself", "Improve yourself: follow your improve-yourself skill."]);
  const chips = $("chips");
  for (const [label, text] of ideas) {
    const c = el("button", "chip", label);
    c.type = "button";
    c.onclick = () => {
      if (/[.?]$/.test(text)) sendMessage(text);
      else { box.value = text; grow(); box.focus(); }
    };
    chips.appendChild(c);
  }
}

function greet() {
  const h = new Date().getHours();
  const said = (h < 5 ? "Still up, Michael?" : h < 12 ? "Good morning, Michael" : h < 18 ? "Good afternoon, Michael" : "Good evening, Michael");
  // A copy whose owner gave no name is served with "friend" in place of the name (src/shared/owner-name.ts): greet without one (E-2942).
  $("greeting").textContent = said.replace(/, friend(\??)$/, "$1");
}

// ---------------------------------------------------------------- views
function show(view) {
  S.view = view;
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("is-on", v.id === "view-" + view));
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("is-on", n.dataset.view === view));
  if (phoneLayout.matches) $("app").classList.add("is-collapsed");
  if (view !== "chat") renderView(view);
}
document.querySelectorAll(".nav-item").forEach((n) => n.addEventListener("click", () => show(n.dataset.view)));
$("new").addEventListener("click", newChat);
$("brand").addEventListener("click", (e) => { e.preventDefault(); newChat(); });
$("collapse").addEventListener("click", () => { $("app").classList.add("is-collapsed"); store.set("impex.side", "0"); });
$("expand").addEventListener("click", () => {
  const open = $("app").classList.contains("is-collapsed");
  $("app").classList.toggle("is-collapsed", !open);
  store.set("impex.side", open ? "1" : "0");
});
$("autonomy").addEventListener("click", () => show("settings"));
$("status").addEventListener("click", () => show("models"));
// Ultra code and Deep code: per device, sent with every message (the server also takes "ultracode:" / "deepcode:"
// at the start of a message, which is how Telegram turns them on).
function syncModes() {
  for (const [k, btn, item] of [["ultracode", "ultracode-btn", "ms-ultra"], ["deepcode", "deepcode-btn", "ms-deep"]]) {
    $(btn).classList.toggle("is-full", S[k]);
    $(btn).setAttribute("aria-pressed", String(S[k]));
    $(item).setAttribute("aria-checked", String(S[k]));
  }
  $("mode-dot").hidden = !(S.ultracode || S.deepcode);
  topSub();
}
function setMode(k, on) {
  S[k] = on;
  store.set("impex." + k, on ? "1" : "");
  syncModes();
  toast((k === "ultracode" ? "Ultra code " : "Deep code ") + (on ? "on" : "off"));
}
$("ultracode-btn").addEventListener("click", () => setMode("ultracode", !S.ultracode));
$("deepcode-btn").addEventListener("click", () => setMode("deepcode", !S.deepcode));

// The header pill's second line, like a chat app: what IMPEX is doing, or which modes are on.
function topSub() {
  const sub = $("top-sub");
  if (!sub) return;
  const modes = [S.ultracode && "Ultra", S.deepcode && "Deep"].filter(Boolean);
  const title = $("title").textContent.trim();
  sub.classList.toggle("is-typing", S.busy);
  sub.textContent = S.busy ? (modes.length ? modes.join(" + ") + " code working…" : "typing…")
    : modes.length ? modes.join(" + ") + " code on" : title || (S.info ? "online" : "connecting…");
}
new MutationObserver(topSub).observe($("title"), { childList: true, characterData: true, subtree: true });

// Keep the menu anchored to the composer whether it is centered or docked.
(() => {
  const sheet = $("menu-sheet");
  const btn = $("menu-btn");
  const panel = sheet.querySelector(".ms-panel");
  const items = [...panel.querySelectorAll("button")];
  for (const item of items) item.tabIndex = -1;
  let closing;
  function placeMenu() {
    const anchor = btn.getBoundingClientRect();
    const viewport = phoneLayout.matches ? chatViewport : null;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? innerHeight);
    const below = bottom - anchor.bottom - 20;
    const above = anchor.top - top - 20;
    const opensUp = below < panel.scrollHeight + 2 && above > below;
    panel.dataset.placement = opensUp ? "above" : "below";
    panel.style.left = `${Math.max(12, Math.min(anchor.left, innerWidth - panel.offsetWidth - 12))}px`;
    panel.style.top = opensUp ? "auto" : `${anchor.bottom + 8}px`;
    panel.style.bottom = opensUp ? `${innerHeight - anchor.top + 8}px` : "auto";
    panel.style.maxHeight = `${Math.max(0, opensUp ? above : below)}px`;
  }
  const open = (on) => {
    clearTimeout(closing);
    btn.setAttribute("aria-expanded", String(on));
    if (on) {
      sheet.hidden = false;
      panel.inert = false;
      panel.scrollTop = 0;
      panel.style.maxHeight = "none";
      placeMenu();
      requestAnimationFrame(() => {
        if (btn.getAttribute("aria-expanded") !== "true") return;
        sheet.classList.add("is-open");
        items[0].focus({ preventScroll: true });
      });
    } else {
      btn.focus({ preventScroll: true });
      panel.inert = true;
      sheet.classList.remove("is-open");
      closing = setTimeout(() => { sheet.hidden = true; }, 200);
    }
  };
  btn.addEventListener("click", () => open(btn.getAttribute("aria-expanded") !== "true"));
  addEventListener("resize", () => { if (!sheet.hidden) placeMenu(); });
  chatViewport?.addEventListener("resize", () => { if (!sheet.hidden) placeMenu(); });
  addEventListener("keydown", (e) => {
    if (btn.getAttribute("aria-expanded") !== "true") return;
    if (e.key === "Escape") { e.preventDefault(); open(false); return; }
    if (e.key === "Tab") { open(false); return; }
    const index = items.indexOf(document.activeElement);
    const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index < 1 ? items.length - 1 : index - 1), Home: 0, End: items.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    items[next].focus();
  });
  sheet.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "ultra") return setMode("ultracode", !S.ultracode); // the sheet stays open: both can be set
    if (act === "deep") return setMode("deepcode", !S.deepcode);
    open(false);
    if (act === "new") $("new").click();
    else if (act === "scheduled") show("scheduled");
    else if (act === "chats") { $("app").classList.remove("is-collapsed"); store.set("impex.side", "1"); requestAnimationFrame(() => $("collapse").focus()); }
    else if (act === "side") $("side-btn").click();
    else if (act === "browser") $("browser-btn").click();
    else if (act === "voice") focusMicrophone();
    else if (act === "bring") { S.tab = "memory"; S.bringing = true; show("knowledge"); }
    else if (act === "settings") show("settings");
  });
})();
syncModes();

const when = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

function pageHead(root, title, lead) {
  root.textContent = "";
  const page = el("div", "page");
  page.appendChild(el("h2", "", title));
  page.appendChild(el("p", "lead", lead));
  root.appendChild(page);
  return page;
}

function item(name, desc, small, badge, actions) {
  const it = el("div", "item");
  const grow_ = el("div", "grow");
  const n = el("div", "name", name);
  if (badge) n.appendChild(el("span", "badge " + (badge[1] || ""), badge[0]));
  grow_.appendChild(n);
  if (desc) grow_.appendChild(el("div", "desc", desc));
  if (small) grow_.appendChild(el("div", "small", small));
  it.appendChild(grow_);
  const row = el("div", "row");
  for (const [label, cls, fn] of actions || []) {
    const b = el("button", "btn sm " + cls, label);
    b.type = "button";
    b.onclick = () => fn(it, b);
    row.appendChild(b);
  }
  if (row.childElementCount) it.appendChild(row);
  return it;
}

/**
 * What ChatGPT, Claude or another assistant knows about him, brought over (ADR-0503): the same reader as the chat's "import my memory from
 * chatgpt", with the steps in sight. Its result stays under the box until the page is left.
 */
async function memoryImportCard(page, view) {
  const card = el("div", "card bring");
  card.id = "memory-import";
  const head = el("div", "row");
  const words = el("div", "grow");
  const importTitle = el("h4", "", "Import from ChatGPT or Claude");
  importTitle.setAttribute("aria-level", "3"); // it stands right under the page's title
  words.append(importTitle, el("p", "why", "Bring over what another assistant already knows about you, so you do not have to tell IMPEX again."));
  const open = el("button", "btn" + (S.bringing ? "" : " go"), S.bringing ? "Close" : "Import memory");
  open.type = "button";
  open.id = "memory-import-open";
  open.setAttribute("aria-expanded", S.bringing ? "true" : "false");
  open.onclick = () => { S.bringing = !S.bringing; if (!S.bringing) S.brought = ""; renderView(view); };
  head.append(words, open);
  card.appendChild(head);
  page.appendChild(card);
  if (!S.bringing) return;
  let b;
  try { b = await api("/v1/memory/import"); } catch (e) { card.appendChild(el("p", "why", "This needs a newer IMPEX: " + e.message)); return; }
  if (S.view !== view || !card.isConnected) return;
  card.appendChild(el("p", "how", "1. Copy this and paste it into ChatGPT, Claude or whichever assistant you used."));
  const ask = el("pre", "", b.prompt);
  ask.id = "memory-import-prompt";
  const copy = el("button", "btn sm", "Copy the text");
  copy.type = "button";
  copy.id = "memory-import-copy";
  copy.onclick = async () => { try { await navigator.clipboard.writeText(b.prompt); copy.textContent = "Copied"; } catch { getSelection().selectAllChildren(ask); toast("Press Ctrl+C to copy it"); } };
  card.append(ask, copy);
  card.appendChild(el("p", "how", "2. Copy its whole answer and paste it here."));
  const box = el("textarea");
  box.id = "memory-import-text";
  box.rows = 5;
  box.placeholder = "Paste the answer here. A list copied from ChatGPT's saved memories or from Claude's memory works too.";
  box.setAttribute("aria-label", "The other assistant's answer");
  card.appendChild(box);
  const row = el("div", "row");
  const go = el("button", "btn go", "Import");
  go.type = "button";
  go.id = "memory-import-go";
  const said = el("p", "why said", S.brought || "Passwords, card, account and ID numbers are left out, and so is anything that would tell IMPEX what it may do without asking.");
  said.id = "memory-import-said";
  said.setAttribute("role", "status");
  // One request at a time. What was refused stays in the box: "paste it in two parts" needs the text to be there still.
  const send = async (body, busy) => {
    const buttons = [...row.querySelectorAll("button")];
    if (buttons.some((b) => b.disabled)) return;
    for (const b of buttons) b.disabled = true;
    go.textContent = busy;
    try { S.brought = (await api("/v1/memory/import", body)).said; } catch (e) {
      said.textContent = e.message;
      go.textContent = "Import";
      for (const b of buttons) b.disabled = false;
      return;
    }
    // The answer may come after they opened another page: it is kept (S.brought) and shown when they come back.
    if (S.view !== view || !card.isConnected) return;
    await renderView(view);
    refreshState();
  };
  go.onclick = () => { if (!box.value.trim()) { said.textContent = "Paste the other assistant's answer into the box first."; box.focus(); return; } send({ text: box.value }, "Importing…"); };
  row.appendChild(go);
  if (b.undoable) {
    const undo = el("button", "btn no", "Undo the last import (" + b.undoable + (b.undoable === 1 ? " note)" : " notes)"));
    undo.type = "button";
    undo.id = "memory-import-undo";
    undo.onclick = () => send({ undo: true }, "Import");
    row.appendChild(undo);
  }
  card.append(row, said);
}

/** Run one of Michael's own changes, then show the page again. */
async function manage(body, done) {
  try {
    const r = await api("/v1/manage", body);
    if (done) toast(done);
    await renderView(S.view);
    refreshState();
    return r;
  } catch (e) {
    toast(e.message, 5000);
    return undefined;
  }
}
const leave = (node, fn) => { node.classList.add("is-leaving"); setTimeout(fn, 240); };

function renderPersonality(page, settings) {
  const section = el("section", "personality-settings");
  section.appendChild(el("h3", "", "Personality"));
  const form = el("form", "set personality-form");
  const field = (name, key, input) => {
    input.id = "personality-" + key;
    const label = el("label", "name", name);
    label.htmlFor = input.id;
    const row = el("div", "personality-field");
    row.append(label, input);
    form.appendChild(row);
    return row;
  };
  const slider = (name, key, low, high) => {
    const input = el("input");
    input.type = "range";
    input.min = 0;
    input.max = 100;
    input.value = settings[key] ?? 50;
    const row = field(name, key, input);
    const ends = el("div", "desc personality-scale");
    ends.id = input.id + "-scale";
    ends.append(el("span", "", low), el("span", "", high));
    input.setAttribute("aria-describedby", ends.id);
    row.appendChild(ends);
    return input;
  };
  const length = slider("Response length", "responseLength", "Short", "Long");
  const friendliness = slider("Friendliness", "friendliness", "Direct", "Warm");
  const custom = el("textarea");
  custom.rows = 3;
  custom.maxLength = 2000;
  custom.placeholder = "For example, use dry humor and explain unfamiliar terms.";
  custom.value = settings.customPersonality ?? "";
  field("Custom personality", "custom", custom);

  const save = el("button", "btn go", "Save personality");
  save.type = "submit";
  const status = el("span", "desc");
  status.setAttribute("role", "status");
  const actions = el("div", "personality-actions");
  actions.append(save, status);
  form.appendChild(actions);
  form.oninput = () => { status.textContent = ""; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    save.disabled = true;
    status.textContent = "Saving…";
    try {
      await api("/v1/settings", {
        responseLength: Number(length.value),
        friendliness: Number(friendliness.value),
        customPersonality: custom.value.trim() || null,
      });
      if (status.textContent === "Saving…") status.textContent = "Saved";
    } catch (err) {
      status.textContent = err.message;
    } finally {
      save.disabled = false;
    }
  };
  section.appendChild(form);
  page.appendChild(section);
}

function updateVoiceOptions(select, selected) {
  const voices = (window.speechSynthesis ? speechSynthesis.getVoices() : []).filter((v) => /^en/i.test(v.lang));
  select.replaceChildren(new Option("Automatic", ""));
  for (const v of voices) select.appendChild(new Option(v.name, v.name, false, v.name === selected));
}

/** "Paid help from Claude" on the Models page (ADR-0401): where Michael enters the key of his organization, the switch, and
    what it has cost. The chat sends him to a box of this name (src/chat/claude-key.ts). The key only ever goes out. */
function claudeBox(page, c) {
  const usd = (n) => "$" + n.toFixed(n > 0 && n < 0.01 ? 4 : 2);
  const link = (p) => {
    const a = el("a", "", "platform.claude.com/" + p);
    a.href = "https://platform.claude.com/" + p;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  };
  const refused = () => {
    const words = el("div", "refused");
    words.setAttribute("role", "alert");
    return words;
  };
  const act = async (body, button, busy, words, done) => {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = busy;
    words.textContent = "";
    try {
      await api("/v1/models/claude", body);
    } catch (e) {
      words.textContent = e.message;
      button.disabled = false;
      button.textContent = label;
      return;
    }
    toast(done, 5000);
    renderView("models");
  };
  const form = () => {
    const box = el("div", "tile claude");
    const steps = el("ol");
    const step = (...parts) => { const li = el("li"); li.append(...parts); steps.appendChild(li); };
    step("In the Claude Console, choose your organization, not your personal account, and copy its Organization ID: ", link("settings/organization"));
    step("Have an API key of that organization ready. To make one, press Create key there and choose one workspace as its scope: ", link("keys/api-keys"));
    step("A small credit such as $20 is plenty, with auto-reload off. If you see “Promotional credits” there, they come from your own Claude plan: use another organization. ", link("spending/billing"));
    const inputs = [["API key of your organization", "password"], ["Organization ID", "text"]].map(([label, type]) => {
      const i = el("input");
      i.type = type;
      i.placeholder = label;
      i.autocomplete = "off";
      i.spellcheck = false;
      i.setAttribute("aria-label", label);
      return i;
    });
    const words = refused();
    const go = el("button", "btn sm go", "Check and switch on");
    go.type = "button";
    go.onclick = () => {
      const [key, organization] = inputs.map((i) => i.value.trim());
      if (!key || !organization) { words.textContent = "Both are needed: the key and the Organization ID."; return; }
      act({ action: "enter", key, organization }, go, "Checking…", words, "Opus 5.6 and Sonnet 5.6 can help now");
    };
    for (const i of inputs) i.onkeydown = (e) => { if (e.key === "Enter") go.click(); };
    box.append(steps, ...inputs, words, go,
      el("div", "small", "The check is free. IMPEX asks Claude whose key it is and refuses it when it is not this organization's. The key stays on your own computers and is never shown again."));
    return box;
  };

  const s = c.spent;
  page.append(el("h3", "", "Paid help from Claude"), el("p", "lead", "Claude Opus 5.6 and Sonnet 5.6, paid by your organization. IMPEX asks them only when coding goes wrong with the free models, for very hard tasks, or when you name one; everything else stays free. All together they can never cost more than " + usd(s.limitUsd) + ", ever."));
  if (c.state === "none") {
    if (s.totalUsd > 0) page.appendChild(el("p", "lead", "So far they have cost " + usd(s.totalUsd) + ". That keeps counting with a new key."));
    page.appendChild(form());
    return;
  }
  const words = refused();
  const badge = { on: ["on", "ok"], off: ["off", ""], waiting: ["waiting", "warn"], resting: ["resting", "warn"], blocked: ["stopped", "bad"] }[c.state];
  const row = item("Opus 5.6 and Sonnet 5.6", c.note || "", "Organization " + c.organization, badge, [
    c.state === "off"
      ? ["Switch on", "go", (_it, b) => act({ action: "on" }, b, "Checking…", words, "Opus 5.6 and Sonnet 5.6 can help again")]
      : ["Switch off", "", (_it, b) => act({ action: "off" }, b, "Switch off", words, "Opus 5.6 and Sonnet 5.6 are off")],
    ["Remove the key", "", (_it, b) => {
      if (b.textContent === "Really remove it") return act({ action: "remove" }, b, b.textContent, words, "The key is gone from IMPEX");
      b.textContent = "Really remove it";
      b.disabled = true; // the second half of a double click is not an answer
      setTimeout(() => { b.disabled = false; }, 700);
    }],
  ]);
  row.classList.add("claude");
  const grow_ = row.querySelector(".grow");
  if (c.counted) {
    const meter = el("div", "meter" + (s.totalUsd >= s.limitUsd * 0.8 ? " hot" : ""));
    const fill = el("i");
    fill.style.width = Math.min(100, Math.max(2, (s.totalUsd / s.limitUsd) * 100)) + "%";
    meter.append(fill, el("span", "", usd(s.totalUsd) + " of at most " + usd(s.limitUsd) + ", ever"));
    grow_.append(meter, el("div", "small", ["today " + usd(s.todayUsd) + " of " + usd(s.dayLimitUsd), "this computer " + usd(s.hereUsd) + " of " + usd(s.hereLimitUsd), s.otherUsd > 0 && "the other one " + usd(s.otherUsd), s.calls + (s.calls === 1 ? " call" : " calls"),
      ...c.models.map((m) => m.name.replace("Claude ", "") + " " + usd(m.usd) + (m.usable ? "" : " (this key can't use it)"))].filter(Boolean).join(" · ")));
  }
  const other = el("details", "trace");
  other.append(el("summary", "", "Enter another key"), form());
  grow_.append(words, other);
  page.appendChild(row);
}

async function renderView(view) {
  const root = $("view-" + view);
  if (view !== "settings") {
    try { S.over = await api("/v1/overview"); } catch { root.textContent = ""; root.appendChild(el("div", "page empty", "IMPEX is not answering.")); return; }
  }
  const o = S.over;
  if (S.view !== view) return;

  if (view === "goals") {
    const page = pageHead(root, "Goals", "Long work IMPEX keeps at by itself, one work session after another, until it is done or needs you.");
    const list = el("div", "list");
    for (const g of o.goals) {
      const tone = { active: ["working", "acc"], blocked: ["needs you", "warn"], done: ["done", "ok"], failed: ["stopped", "bad"], cancelled: ["cancelled", ""] }[g.status] || [g.status, ""];
      const acts = [];
      if (g.sessionId) acts.push(["Open", "", () => openChat(g.sessionId, g.title)]);
      if (g.status === "active") acts.push(["Cancel", "no", () => manage({ kind: "goal", action: "cancel", id: g.id }, "Goal cancelled")]);
      else {
        if (g.status !== "done") acts.push(["Resume", "", () => manage({ kind: "goal", action: "resume", id: g.id }, "Goal resumed")]);
        acts.push(["Remove", "", (node) => leave(node, () => manage({ kind: "goal", action: "delete", id: g.id }))]);
      }
      list.appendChild(item(g.title, g.status === "blocked" && g.needs ? g.needs : clip(g.notes || g.objective, 320), "Session " + g.rounds + (g.full ? ", until it is done" : " of " + g.maxRounds) + " · $" + g.costUsd.toFixed(2) + " · updated " + when(g.updatedAt), tone, acts));
    }
    page.appendChild(o.goals.length ? list : el("div", "empty", "No goals yet. Type /goal and what you want done: IMPEX keeps at it until all of it is done well."));
    const start = el("button", "btn go", "Start a goal");
    start.type = "button";
    start.onclick = () => { show("chat"); box.value = "/goal "; grow(); box.focus(); };
    page.appendChild(el("h3", "", "New"));
    page.appendChild(start);
  }

  if (view === "workflows") {
    const page = pageHead(root, "Workflows", "Daily prompted routines IMPEX runs by itself. Edit prompts, change schedules, turn them off or on.");
    const list = el("div", "list");
    for (const w of o.workflows || []) {
      const acts = [];
      acts.push(["Edit", "", (node) => {
        const t = prompt("Prompt for \"" + w.title + "\":", w.prompt);
        if (t !== null) {
          const cron = prompt("Cron schedule (minute hour day month weekday):", w.cron);
          if (cron !== null) manage({ kind: "workflow", action: "update", id: w.id, title: w.title, prompt: t, cron, enabled: w.enabled }, "Workflow updated");
        }
      }]);
      acts.push([w.enabled ? "Pause" : "Resume", "", (node) => manage({ kind: "workflow", action: "update", id: w.id, title: w.title, prompt: w.prompt, cron: w.cron, enabled: !w.enabled }, w.enabled ? "Workflow paused" : "Workflow resumed")]);
      acts.push(["Remove", "", (node) => leave(node, () => manage({ kind: "workflow", action: "remove", id: w.id }, "Workflow removed"))]);
      list.appendChild(item(w.title, clip(w.prompt, 300), w.cron + " · " + (w.enabled ? "enabled" : "paused"), w.enabled ? ["ok", ""] : ["warn", ""], acts));
    }
    page.appendChild(o.workflows && o.workflows.length ? list : el("div", "empty", "No workflows yet. Add one below."));
    page.appendChild(el("h3", "", "New workflow"));
    const nameIn = el("input", "input"); nameIn.placeholder = "Name";
    const promptIn = el("textarea", "textarea"); promptIn.placeholder = "What IMPEX should do (e.g. “Check the news and email me a summary”)";
    const cronIn = el("input", "input"); cronIn.placeholder = "Cron (e.g. 0 8 * * *)";
    const addBtn = el("button", "btn go", "Add");
    addBtn.type = "button";
    addBtn.onclick = async () => {
      if (!nameIn.value || !promptIn.value) return;
      const cron = cronIn.value || "0 8 * * *";
      await manage({ kind: "workflow", action: "add", title: nameIn.value, prompt: promptIn.value, cron }, "Workflow added");
      nameIn.value = ""; promptIn.value = ""; cronIn.value = "";
      renderView("workflows");
    };
    page.appendChild(nameIn); page.appendChild(promptIn); page.appendChild(cronIn); page.appendChild(addBtn);
  }

  if (view === "automations") {
    const page = pageHead(root, "Automations", "Things IMPEX does on a schedule and messages you about. Ask in chat for anything else: “every Friday at 4…”, “tell me when…”.");
    const presets = [
      ["morning-briefing", "Morning briefing", "Every day at 8:00: weather, your schedule, mail that needs you, three headlines.", "Give Michael his morning briefing"],
      ["evening-recap", "Evening recap", "Every day at 21:00: what is waiting on you and what runs tomorrow. Silent when there is nothing.", "Evening recap for Michael"],
      ["weekly-improve", "Weekly self-improvement", "Once a week at 3:00: IMPEX studies its mistakes and other agents, then upgrades its skills and lessons.", "Improve yourself"],
      ["news-watch", "News watch", "Every day at 12:00: only stories that are new on the topics you follow. Silent when there is nothing new.", "News watch for Michael"],
      ["waiting-emails", "Waiting emails", "Weekdays at 8:00: who waits for your answer by email, and who has not answered you for three days. Each one once; silent when there is nothing.", "Emails that wait for an answer"],
      ["model-health", "Model health", "Every day at 9:00: tells you when too few free models are working and what to do.", "Model health check"],
    ];
    const grid = el("div", "grid");
    for (const [id, name, desc, marker] of presets) {
      const on = o.schedules.find((j) => j.objective.startsWith(marker));
      const tile = el("div", "tile");
      const head = el("div", "name", name);
      if (on) head.appendChild(el("span", "badge ok", "on"));
      tile.append(head, el("div", "desc", desc + (on ? " Next: " + when(on.next) + "." : "")));
      const b = el("button", "btn sm" + (on ? "" : " go"), on ? "Turn off" : "Turn on");
      b.type = "button";
      b.onclick = async () => {
        if (b.disabled) return; // one click, one request: a double click used to add the preset twice
        b.disabled = true;
        try {
          await (on ? manage({ kind: "schedule", action: "cancel", id: on.id }, name + " is off") : manage({ kind: "schedule", action: "add", preset: id }, name + " is on"));
        } finally { b.disabled = false; }
      };
      tile.appendChild(b);
      grid.appendChild(tile);
    }
    page.appendChild(grid);
    page.appendChild(el("h3", "", "Everything scheduled"));
    const list = el("div", "list");
    for (const j of o.schedules) {
      list.appendChild(item(clip(j.objective, 160), "", "Next " + when(j.next) + " · " + j.repeat, j.quiet ? ["watch", "acc"] : null,
        [["Cancel", "no", (node) => leave(node, () => manage({ kind: "schedule", action: "cancel", id: j.id }))]]));
    }
    page.appendChild(o.schedules.length ? list : el("div", "empty", "Nothing is scheduled."));
  }

  if (view === "connections") {
    const page = pageHead(root, "Connectors", "Connect a Google account, a hosted MCP connector, or an HTTPS API. You can also ask IMPEX to connect from chat.");
    // His accounts in one place (ADR-0514, E-2855): who is signed in, how, what he allowed, when it last worked. The buttons below change them.
    if (o.accounts?.length) {
      page.appendChild(el("h3", "", "Your accounts"));
      const acc = el("div", "list");
      const HOW = { oauth: "signed in at the service", api_key: "with your key", connector: "connector", browser_session: "in IMPEX's browser" };
      const MAY = { api_key: "what your key allows", connector: "what you allowed on its page, if it asked", browser_session: "what you can do there yourself" };
      const TONE = { connected: ["working", "ok"], unverified: ["not proven yet", "warn"], needs_sign_in: ["sign in needed", "warn"], locked: ["vault locked", "warn"], error: ["not working", "bad"] };
      // `health` and `permissions` are mostly written for the model (they name its tools): here the state is said to him (E-2869). Only a
      // connection that waits for his sign-in already says it in words for him (`needs` in the connection manager).
      const now = (a) => a.status === "needs_sign_in" ? (a.id === "google" ? "Google no longer accepts the sign-in" : a.id.startsWith("gmail:") ? "Google no longer accepts the sign-in: ask IMPEX in the chat to add this Gmail account again" : a.health)
        : a.status === "locked" ? "unlock the vault to use it" : a.status === "error" ? "its row below says why"
        : a.lastRefusedAt ? "a permission was missing for the last request" : a.status === "unverified" ? "no request has worked yet since it was set up" : "";
      for (const a of o.accounts) {
        const acts = [];
        // "setup" would answer that Google is connected: the sign-in is kept until the new one is there. "reconnect" asks for the same permissions again (E-2867).
        if (a.id === "google" && a.status === "needs_sign_in") acts.push(["Sign in again", "go", () => beginSetup({ action: "reconnect", id: "google" })]);
        if (a.id === "google" && (a.status === "connected" || a.status === "unverified") && !a.capabilities.some((c) => /youtube/i.test(c))) acts.push(["Add YouTube", "", () => beginSetup({ name: "youtube" })]);
        const may = MAY[a.method] || a.permissions.join("; ");
        const facts = [HOW[a.method] || a.method, may ? "allowed: " + may : "", a.lastOkAt ? "last worked " + new Date(a.lastOkAt).toLocaleString() : "", now(a)].filter(Boolean).join(" · ");
        acc.appendChild(item(a.service + (a.isDefault ? " (default)" : ""), a.identity ? "Signed in as " + a.identity : "Who is signed in: not known", facts, TONE[a.status] || [a.status, "warn"], acts));
      }
      page.appendChild(acc);
    }
    // His phone by iMessage (ADR-0519): link the number with a code texted from the phone, test, disconnect. The sender is the IMPEX number.
    const im = el("details", "tile");
    im.appendChild(el("summary", "", "iMessage reminders"));
    const imStatus = el("p", "", "Checking…");
    const imFacts = el("div", "list");
    const imCode = el("p", "");
    const imForm = el("form", "list");
    const imRow = el("label", "row");
    imRow.appendChild(el("span", "", "Your phone number"));
    const imPhone = el("input");
    imPhone.name = "phone"; imPhone.type = "tel"; imPhone.autocomplete = "tel"; imPhone.placeholder = "+1 415 555 0123"; imPhone.required = true;
    imRow.appendChild(imPhone);
    const imLink = el("button", "btn sm go", "Link my phone");
    imForm.append(imRow, imLink);
    const imActions = el("div", "row");
    const imCheck = el("button", "btn sm", "Check now"), imTest = el("button", "btn sm go", "Send a test iMessage"), imOff = el("button", "btn sm", "Disconnect"), imReminders = el("button", "btn sm", "Scheduled reminders");
    for (const b of [imCheck, imTest, imOff, imReminders]) { b.type = "button"; imActions.appendChild(b); }
    const IM_STATE = { sending: "sending", retry: "waits, tried again", accepted_by_line: "accepted by the IMPEX line", sent_to_apple: "handed to Apple's network, not confirmed", delivered: "delivered", read: "read", failed: "failed", gave_up: "not sent", unconfirmed: "taken by the IMPEX line, never confirmed as sent" };
    const showIm = (s) => {
      const linked = s.state === "linked";
      imStatus.textContent = ({
        off: "iMessage reminders are switched off on this IMPEX (IMPEX_IMESSAGE_URL=off).",
        none: "Get your reminders as real iMessages. Enter your phone number, then text the code from that phone to your IMPEX iMessage chat. The messages come from the IMPEX number, not from your own Apple account.",
        waiting: "Waiting for the code. Text it from your phone to your IMPEX iMessage chat.",
        linked: "Linked. Reminders you set here arrive on your phone as iMessages from the IMPEX number.",
      })[s.state] || "";
      imFacts.replaceChildren();
      const fact = (a, b) => { const r = el("div", "row"); r.append(el("span", "", a), el("b", "", b)); imFacts.appendChild(r); };
      if (s.state !== "off") {
        fact("Connection to the IMPEX line", s.reachable ? "answers" : linked || s.state === "waiting" ? "no answer at the last try" : "not asked yet");
        if (s.phone) fact("Linked phone", s.phone + (linked ? " (verified by a code texted from it)" : " (not verified yet)"));
        fact("Sends as", "the IMPEX iMessage number");
        if (linked) {
          fact("Your texts there are answered by", s.twoWay ? "this IMPEX app" : "IMPEX on the line (text \"use my app\" to change)");
          fact("Last message confirmed delivered", s.lastDelivered ? when(s.lastDelivered) : "none yet");
          fact("Reminders scheduled", String(s.scheduled));
          fact("Waiting to be sent again", String(s.pending));
          fact("Not sent", String(s.failed));
          for (const r of s.recent.slice(0, 5)) fact(clip(r.title || "Message", 60) + " · " + when(r.at), IM_STATE[r.state] || r.state);
        }
        if (s.lastError && !linked) fact("Last problem", s.lastError);
      }
      imForm.hidden = linked || s.state === "off";
      imCheck.hidden = s.state !== "waiting" && !linked;
      imTest.hidden = !linked;
      imOff.hidden = !linked && s.state !== "waiting";
      imReminders.hidden = !linked;
      if (s.state !== "waiting") imCode.textContent = "";
    };
    const loadIm = async (fresh) => { try { showIm(await api("/v1/imessage" + (fresh ? "?fresh=1" : ""))); } catch (error) { imStatus.textContent = error.message; } };
    im.addEventListener("toggle", () => { if (im.open) void loadIm(true); });
    imForm.onsubmit = async (event) => {
      event.preventDefault();
      imLink.disabled = true;
      try {
        const r = await api("/v1/imessage/link", { phone: imPhone.value });
        showIm(r.status);
        imCode.textContent = "From " + r.phone + ", text this to your IMPEX iMessage chat within " + r.minutes + " minutes:  link " + r.code;
      } catch (error) { imStatus.textContent = error.message; }
      finally { imLink.disabled = false; }
    };
    imCheck.onclick = () => void loadIm(true);
    imTest.onclick = async () => {
      imTest.disabled = true;
      try { const r = await api("/v1/imessage/test", {}); showIm(r.status); imCode.textContent = "Test: " + (IM_STATE[r.sent.state] || r.sent.state) + ". Look at your phone."; }
      catch (error) { imCode.textContent = error.message; }
      finally { imTest.disabled = false; }
    };
    imOff.onclick = async () => { try { showIm(await api("/v1/imessage", undefined, { method: "DELETE" })); imPhone.value = ""; } catch (error) { imStatus.textContent = error.message; } };
    imReminders.onclick = () => document.querySelector('[data-view="scheduled"], [data-view="schedule"], [data-view="automations"]')?.click();
    im.append(imStatus, imFacts, imCode, imForm, imActions);
    page.appendChild(im);
    const photon = el("details", "tile");
    photon.appendChild(el("summary", "", "Photon Beta iMessage"));
    const photonStatus = el("p", "", "Checking pairing status…");
    const photonForm = el("form", "list");
    const photonFields = [
      ["projectId", "PHOTON_PROJECT_ID", "text"],
      ["apiKey", "PHOTON_PROJECT_API_KEY", "password"],
      ["webhookSecret", "PHOTON_WEBHOOK_SECRET", "password"],
      ["ownerPhone", "Your phone in international format", "tel"],
    ];
    for (const [name, label, type] of photonFields) {
      const field = el("input", "input");
      field.name = name;
      field.type = type;
      field.autocomplete = "off";
      field.required = true;
      const row = el("label", "", label);
      row.appendChild(field);
      photonForm.appendChild(row);
    }
    const verifyPhoton = el("button", "btn sm go", "Verify assignment");
    const disconnectPhoton = el("button", "btn sm", "Disconnect");
    disconnectPhoton.type = "button";
    disconnectPhoton.hidden = true;
    photonForm.append(verifyPhoton, disconnectPhoton);
    const result = el("div", "");
    const showPhotonState = async () => {
      try {
        const { state, projectId } = await api("/v1/photon");
        photonStatus.textContent = ({
          "vault-locked": "Unlock the IMPEX vault to set up iMessage.",
          disconnected: "Create a shared iMessage assignment in Photon. Subscribe to message.received at /photon/webhook on your IMPEX HTTPS host.",
          "awaiting-message": "Waiting for the pairing message. Send it in Apple Messages, then refresh this panel.",
          expired: "The pairing request expired. Verify the assignment again.",
          paired: "Your phone is paired. Send IMPEX a message to start. Photon usage may be billed by your provider.",
        })[state] || "Photon pairing status is unavailable.";
        if (projectId) photonForm.elements.projectId.value = projectId;
        disconnectPhoton.hidden = !projectId;
      } catch (error) { photonStatus.textContent = error.message; }
    };
    photon.addEventListener("toggle", () => { if (photon.open) void showPhotonState(); });
    photonForm.onsubmit = async (event) => {
      event.preventDefault();
      verifyPhoton.disabled = true;
      result.replaceChildren();
      const fields = Object.fromEntries(new FormData(photonForm));
      photonForm.elements.apiKey.value = "";
      photonForm.elements.webhookSecret.value = "";
      try {
        const pairing = await api("/v1/photon", fields);
        const link = el("a", "btn sm go", "Connect iMessage");
        link.href = pairing.url;
        result.append(link, el("p", "", "Send as a blue iMessage. If Apple Messages shows SMS, stop."));
        result.append(el("p", "", "To " + pairing.number + ": " + pairing.message));
        await showPhotonState();
      } catch (error) { photonStatus.textContent = error.message; }
      finally { verifyPhoton.disabled = false; }
    };
    disconnectPhoton.onclick = async () => {
      try {
        await api("/v1/photon", undefined, { method: "DELETE" });
        result.replaceChildren();
        await showPhotonState();
      } catch (error) { photonStatus.textContent = error.message; }
    };
    photon.append(photonStatus, photonForm, result);
    page.appendChild(photon);
    const beginSetup = async (body) => {
      const r = await manage({ kind: "connection", action: "setup", ...body });
      if (r?.connection?.signInUrl) {
        const link = new URL(r.connection.signInUrl);
        location.assign(link.pathname + link.search);
      }
    };
    const list = el("div", "list");
    for (const c of o.connections) {
      const provider = o.catalog.find((entry) => entry.id === c.name && entry.keySetup);
      const legacy = provider && c.url !== provider.url;
      const tone = c.status === "connected" ? (c.verified === false ? [c.tools + " tools, sign-in not verified", "warn"] : [c.tools + " tools", "ok"]) : c.status === "configured" ? ["configured", "warn"] : c.status === "sign_in" ? ["sign in needed", "warn"] : ["needs attention", "bad"];
      const acts = [];
      if (c.status === "sign_in" && c.signInUrl) acts.push(["Sign in", "go", () => window.open(c.signInUrl, "_blank", "noopener")]);
      if (provider || c.usesKey || c.apiMethod) acts.push([legacy ? "Use official connector" : c.usesKey ? "Verify or update key" : "Set up", "", () => beginSetup({ name: c.name })]);
      else if (c.status !== "connected") acts.push(["Try again", "", (_n, b) => { b.disabled = true; manage({ kind: "connection", action: "reconnect", id: c.name }); }]);
      if (!provider && !c.usesKey && !c.apiMethod && c.status === "error") acts.push(["Edit setup", "", () => beginSetup({ name: c.name })]);
      acts.push(["Remove", "", (node) => leave(node, () => manage({ kind: "connection", action: "remove", id: c.name }))]);
      list.appendChild(item(c.title, c.about, legacy ? "This connection uses a previous endpoint. Set up the first-party connector to switch." : c.error || (c.status === "connected" && c.verified === false ? "The tool list loaded. The sign-in is proven by the first request that succeeds." : c.status === "configured" ? "Access is checked on the first successful request." : c.groups?.length > 1 ? "Tool groups: " + c.groups.join(", ") : ""), tone, acts));
    }
    page.appendChild(o.connections.length ? list : el("div", "empty", "Nothing connected yet."));
    page.appendChild(el("h3", "", "Add a connection"));
    const grid = el("div", "grid");
    const have = new Set(o.connections.map((c) => c.name));
    for (const c of o.catalog.filter((x) => !have.has(x.id))) {
      const tile = el("div", "tile");
      tile.append(el("div", "name", c.title), el("div", "desc", c.about));
      const b = el("button", "btn sm go", "Connect");
      b.type = "button";
      b.onclick = async () => {
        b.disabled = true;
        b.textContent = "Connecting…";
        if (c.id === "google" || c.keySetup) return beginSetup({ name: c.id });
        const r = await manage({ kind: "connection", action: "add", name: c.id });
        if (r && r.connection && r.connection.status === "sign_in") toast("Sign in to " + c.title + " in the browser tab that just opened", 7000);
      };
      tile.appendChild(b);
      grid.appendChild(tile);
    }
    page.appendChild(grid);
    page.appendChild(el("h3", "", "Any other connector"));
    page.appendChild(el("p", "lead", "Enter a service name and, if you have it, the HTTPS address of its MCP server or API endpoint."));
    const f = el("div", "field");
    const nameIn = el("input");
    nameIn.placeholder = "Name";
    nameIn.style.maxWidth = "180px";
    const urlIn = el("input");
    urlIn.placeholder = "https://…";
    const add = el("button", "btn go", "Connect");
    add.type = "button";
    add.onclick = () => {
      const name = nameIn.value.trim();
      const url = urlIn.value.trim();
      if (!name || (url && !/^https:\/\//.test(url))) return toast("Enter a service name and use HTTPS for the address");
      beginSetup({ name, ...(url ? { url } : {}) });
    };
    f.append(nameIn, urlIn, add);
    page.appendChild(f);
    // Re-render for a pending sign-in, but never while the owner is filling in a form (it wiped the Photon fields).
    const refreshConnectorStatus = () => {
      if (S.view !== "connections" || !page.isConnected) return;
      if (photon.open || im.open || page.contains(document.activeElement) || nameIn.value || urlIn.value) {
        setTimeout(refreshConnectorStatus, 4000);
        return;
      }
      void renderView("connections");
    };
    if (o.connections.some((c) => c.status === "sign_in")) setTimeout(refreshConnectorStatus, 4000);
  }

  if (view === "knowledge") {
    const page = pageHead(root, "Memory & skills", "What IMPEX knows about you, the procedures it follows, what it studied and kept, and the lessons it took from its mistakes.");
    const tabs = el("div", "tabs");
    for (const [id, label] of [["memory", "Memory (" + o.memory.length + ")"], ["skills", "Skills (" + o.skills.length + ")"], ["learned", "Learned"], ["lessons", "Lessons (" + o.lessons.length + ")"], ["did", "What it did"], ["tasks", "History"]]) {
      const t = el("button", "tab" + (S.tab === id ? " is-on" : ""), label);
      t.type = "button";
      t.onclick = () => { S.tab = id; renderView("knowledge"); };
      tabs.appendChild(t);
    }
    page.appendChild(tabs);
    if (S.tab === "memory") await memoryImportCard(page, view);
    if (S.view !== view || !page.isConnected) return; // another tab was drawn while the card loaded
    const list = el("div", "list");
    list.style.marginTop = "16px";
    const del = (kind, id) => [["Delete", "no", (node) => leave(node, () => manage({ kind, action: "delete", id }))]];
    // ADR-0135: each note says what kind it is, who wrote it and how sure IMPEX is; Edit corrects it, Confirm makes a guess certain.
    if (S.tab === "memory") for (const m of o.memory) {
      const from = { owner: "from you", learned: "learned from your corrections", model: "saved by IMPEX" }[m.source] || "";
      const sure = m.confidence && m.confidence !== "confirmed" ? m.confidence : "";
      const badge = sure ? [sure, "warn"] : null;
      const acts = [["Edit", "", () => { const t = prompt("Correct this memory:", m.text); if (t && t.trim() && t.trim() !== m.text) manage({ kind: "memory", action: "update", id: m.id, prompt: t.trim() }, "Corrected."); }]];
      if (sure) acts.push(["Confirm", "", () => manage({ kind: "memory", action: "confirm", id: m.id }, "Confirmed.")]);
      list.appendChild(item(m.text, "", [m.dim ? "how to answer you" : m.kind, from, when(m.updatedAt)].filter(Boolean).join(" · "), badge, acts.concat(del("memory", m.id))));
    }
    if (S.tab === "skills") {
      for (const s of o.skills) {
        const it = item(s.name, s.description, "used " + s.uses + " times" + (s.wins || s.fails ? " · " + s.wins + " worked, " + s.fails + " did not" : ""), null, del("skill", s.name));
        const d = el("details", "trace");
        d.append(el("summary", "", "Steps"), el("div", "desc", s.steps));
        it.querySelector(".grow").appendChild(d);
        list.appendChild(it);
      }
    }
    // ADR-0513: what IMPEX and Dive studied and kept. Each note shows what it has earned, where it came from and how it went when tried.
    if (S.tab === "learned") {
      let k;
      try { k = await api("/v1/knowledge" + (S.learnedQuery ? "?q=" + encodeURIComponent(S.learnedQuery) : "")); } catch (e) { k = { count: 0, notes: [], failed: e.message }; }
      if (S.view !== view || S.tab !== "learned") return;
      const box = el("div", "field");
      const find = el("input");
      find.type = "search";
      find.placeholder = "Search what was learned (" + k.count + " notes)";
      find.value = S.learnedQuery || "";
      find.setAttribute("aria-label", "Search what was learned");
      find.onkeydown = (e) => { if (e.key === "Enter") { S.learnedQuery = find.value.trim(); renderView("knowledge"); } };
      box.appendChild(find);
      page.appendChild(box);
      const day = (t) => String(t || "").slice(0, 10);
      const tone = { tested: "ok", verified: "ok", supported: "acc", unverified: "warn", disputed: "warn", failed: "bad" };
      const says = { tested: "tried, it worked", verified: "verified", supported: "supported", unverified: "not verified", disputed: "sources disagree", failed: "tried, did not work" };
      const how = { read: "page read", "video-watched": "video, watched and heard", "video-transcript": "video, transcript only", "video-metadata": "video, title only (not watched)", practice: "found out by doing", screen: "seen on the screen", owner: "you said it" };
      for (const n of k.notes) {
        const from = n.sources.map((x) => x.publisher || how[x.how] || x.how).filter((x, i, all) => all.indexOf(x) === i).join(", ");
        const small = [n.subject + (n.version ? " " + n.version : ""), n.category, "confidence " + n.confidence + " of 100", "learned " + day(n.acquiredAt) + " by " + (n.by === "dive" ? "Dive" : "IMPEX"), "last checked " + day(n.verifiedAt) + (n.stale ? " (needs a fresh check)" : ""), "from " + from, n.uses ? "used " + n.uses + " times" : ""].filter(Boolean).join(" · ");
        const it = item(n.title, n.explanation, small, [says[n.standing] || n.standing, tone[n.standing] || ""], [["Delete", "no", (node) => leave(node, async () => { try { await api("/v1/knowledge/" + encodeURIComponent(n.id), undefined, { method: "DELETE" }); toast("Removed."); } catch (e) { toast(e.message); } renderView("knowledge"); })]]);
        const d = el("details", "trace");
        d.appendChild(el("summary", "", n.instructions ? "Steps, sources and tries" : "Sources and tries"));
        const line = (label, text) => { if (text) d.appendChild(el("div", "desc", label + ": " + text)); };
        line("How", n.instructions);
        line("Needs", (n.tools || []).join(", "));
        line("Expected result", n.expect);
        line("How to check", n.check);
        for (const x of n.sources) {
          const row = el("div", "desc", "Source: " + (how[x.how] || x.how) + (x.official ? ", official" : "") + ", " + day(x.readAt) + (x.published ? ", published " + day(x.published) : "") + " ");
          if (x.url && /^https:\/\//.test(x.url)) { const a = el("a", "", x.url); a.href = x.url; a.target = "_blank"; a.rel = "noopener noreferrer"; row.appendChild(a); }
          d.appendChild(row);
        }
        for (const t of n.trials || []) line((t.ok ? "Worked" : "Did not work") + " " + day(t.at) + " (" + (t.by === "dive" ? "Dive" : "IMPEX") + ")", t.note);
        for (const x of n.doubts || []) line("Doubt " + day(x.at), x.why + ": " + x.text);
        for (const h of n.history || []) line("Before " + day(h.at), (h.why || "replaced") + (h.explanation ? ": " + h.explanation : ""));
        if (n.newer) line("Newer version on file", n.newer);
        it.querySelector(".grow").appendChild(d);
        list.appendChild(it);
      }
      if (k.failed) list.appendChild(el("div", "empty", k.failed));
    }
    if (S.tab === "lessons") {
      for (const l of o.lessons) list.appendChild(item("When " + l.when, l.advice, { michael: "from your correction", self: "from its own mistake", research: "from research", seed: "built in" }[l.source] || l.source, null, del("lesson", l.id)));
      for (const f of o.failures) list.appendChild(item(f, "", "repeated tool failure (clears itself when it works again)"));
    }
    if (S.tab === "did") {
      let did;
      try { did = await api("/v1/activity?since=this%20week&limit=200"); } catch (e) { did = { found: [], failed: e.message }; }
      if (S.view !== view || S.tab !== "did") return;
      const tone = { failed: ["failed", "bad"], declined: ["you said no", "warn"], held: ["needed your yes", "warn"], unclear: ["unclear", "warn"] };
      for (const a of did.found) list.appendChild(item(a.words, "", when(a.at) + (a.times > 1 ? " · " + a.times + " times" : "") + (a.alone ? " · on its own (a plan, goal or watch)" : ""), tone[a.outcome] || null,
        a.session && a.session !== "schedule" && !a.session.startsWith("sub-") ? [["Open", "", () => openChat(a.session, a.words)]] : []));
      if (did.more) list.appendChild(el("div", "empty", "And " + did.more + " more this week. Ask in a chat for one day or one kind."));
      if (did.failed) list.appendChild(el("div", "empty", did.failed));
    }
    if (S.tab === "tasks") {
      for (const t of o.tasks) {
        const tone = t.status === "done" && !t.unfinished ? ["done", "ok"] : t.status === "failed" ? ["failed", "bad"] : [t.unfinished ? "unfinished" : t.status, "warn"];
        list.appendChild(item(t.objective, "", when(t.at) + " · " + t.steps + " steps" + (t.costUsd ? " · $" + t.costUsd.toFixed(4) : ""), tone,
          t.session.startsWith("sub-") ? [] : [["Open", "", () => openChat(t.session, t.objective)]]));
      }
    }
    page.appendChild(list.childElementCount ? list : el("div", "empty", { memory: "Nothing remembered yet. Tell IMPEX “remember that…”, or import what ChatGPT or Claude knows about you above.", skills: "No skills yet.", learned: S.learnedQuery ? "Nothing learned fits that search." : "Nothing studied yet. Ask IMPEX to learn something, for example “learn how to use Pico CSS”.", lessons: "No lessons yet.", did: "Nothing sent, saved or changed this week.", tasks: "No tasks yet." }[S.tab]));
  }

  if (view === "models") {
    let m;
    let claude;
    try { [m, claude] = await Promise.all([api("/v1/models"), api("/v1/models/claude")]); } catch (e) { root.textContent = ""; root.appendChild(el("div", "page empty", e.message)); return; }
    if (S.view !== view) return;
    const page = pageHead(root, "Models", "See which models IMPEX can use and browse options for chat, coding, vision, speech, and media.");
    const short = (n) => (n >= 10000 ? Math.round(n / 1000) + "K" : String(n));
    const span = (ms) => (ms < 90000 ? Math.ceil(ms / 1000) + " s" : ms < 5400000 ? Math.ceil(ms / 60000) + " min" : (ms / 3600000).toFixed(1) + " h");
    const ready = m.models.filter((x) => x.state === "ready").length;
    const dayUsed = m.models.reduce((n, x) => n + (x.day ? x.day.tokens : 0), 0);
    const dayCap = m.models.reduce((n, x) => n + ((x.limits && x.limits.tpd) || 0), 0);
    const hoursIn = Math.max(1, new Date().getHours() + new Date().getMinutes() / 60);
    const perHour = dayUsed / hoursIn;
    const left = dayCap - dayUsed;
    page.appendChild(el("p", "lead", "Today: " + short(dayUsed) + " tokens used" + (dayCap ? " of about " + short(dayCap) + " known daily allowance" : "") + (dayCap && perHour > 0 ? (left / perHour < 24 - hoursIn ? ". At this pace the known allowances run out in about " + Math.max(1, Math.round(left / perHour)) + " h." : ". At this pace they last the day.") : ".")));
    if (claude.state !== "absent") claudeBox(page, claude);
    page.appendChild(el("h3", "", "In the rotation: " + ready + " of " + m.models.length + " ready"));
    const list = el("div", "list");
    m.models.forEach((x, n) => {
      const badge = x.state === "off" ? ["off", "bad"] : x.state !== "ready" ? ["resting " + span(x.readyInMs), "warn"] : x.next ? ["answers next", "acc"] : x.saving ? ["being saved", "warn"] : ["ready", "ok"];
      const L = x.limits || {};
      const lim = [L.tpm && short(L.tpm) + " tokens a minute", L.rpm && short(L.rpm) + " requests a minute", L.tpd && short(L.tpd) + " tokens a day", L.rpd && short(L.rpd) + " requests a day"].filter(Boolean).join(" · ");
      const desc = x.state === "off" ? "Off: " + (x.reason || "disabled") + "." : (lim ? "Allows " + lim + "." : "Its limits are learned from its first replies.") + (x.why ? " Now: " + x.why + "." : "");
      const used = (x.free ? "Free" : "Paid") + (x.vision ? " · sees pictures" : "") + (x.keepsPrivate ? " · keeps business data private" : "") + (x.day.requests ? " · today " + x.day.requests + " requests, " + short(x.day.tokens) + " tokens" : " · not used today");
      const row = item((n + 1) + ". " + x.providerName + " · " + x.model, desc, used, badge);
      // How much of its minute and its day is used: the bar turns amber past the switching point.
      const u = x.usage || {};
      for (const [label, value] of [["minute", u.minute], ["day", u.day]]) {
        if (value === undefined) continue;
        const meter = el("div", "meter" + (value * 100 >= m.switchAt ? " hot" : ""));
        meter.title = Math.round(value * 100) + "% of its " + label + " used";
        const fill = el("i");
        fill.style.width = Math.max(2, Math.round(value * 100)) + "%";
        meter.append(fill, el("span", "", label + " " + Math.round(value * 100) + "%"));
        row.querySelector(".grow").appendChild(meter);
      }
      list.appendChild(row);
    });
    page.appendChild(m.models.length ? list : el("div", "empty", "No model is switched on."));
    // Michael's business data (S-02): only to providers whose terms rule out training and human review, unless he says otherwise.
    const strict = m.privateRouting !== "off";
    page.appendChild(el("h3", "", "Business data"));
    page.appendChild(el("p", "lead", strict
      ? "Kept private: a task that reads your mail, contacts, calendar or customer records uses only the models marked “keeps business data private”, whose providers do not train on what they are sent or have people read it."
      : "Not kept private: every model may be sent your mail, contacts and customer records, including free providers that train on what they are sent or have people read it."));
    const privacy = el("button", "btn sm", strict ? "Let every model have business data" : "Keep business data private");
    privacy.type = "button";
    privacy.onclick = async () => {
      privacy.disabled = true;
      try { await api("/v1/settings", { privateRouting: strict ? "off" : null }); toast(strict ? "Every model may now have business data" : "Business data is kept private"); } catch (e) { toast(e.message, 5000); }
      renderView("models");
    };
    page.appendChild(privacy);
    const again = el("button", "btn sm", "Look for new models");
    again.type = "button";
    again.onclick = async () => {
      again.disabled = true;
      again.textContent = "Looking…";
      try { await api("/v1/models/refresh", {}); toast("Model lists refreshed"); } catch (e) { toast(e.message, 5000); }
      renderView("models");
    };
    page.appendChild(again);

    if (m.openModels?.length) {
      const library = el("details", "trace");
      library.appendChild(el("summary", "", "Open-model library"));
      const cards = el("div", "list");
      for (const model of m.openModels) {
        const row = item(model.name, model.capability, model.license + " · " + model.access,
          [model.status, model.status === "Configured" || model.status === "In rotation" ? "ok" : ""]);
        const source = el("a", "small", "Model card");
        source.href = model.source;
        source.target = "_blank";
        source.rel = "noopener noreferrer";
        row.querySelector(".grow").appendChild(source);
        cards.appendChild(row);
      }
      library.appendChild(cards);
      page.appendChild(library);
    }

    const own = m.providers.find((p) => p.id === "modelhost" && p.on);
    if (own) {
      page.appendChild(el("h3", "", own.name));
      page.appendChild(el("p", "lead", "Connected. IMPEX asks it when no other model can answer, or when you name one of its models. The same server carries IMPEX's own computer; ask \"how is your own computer?\" to see how it stands. Disconnect it here before you delete that server at Oracle: its address then goes to somebody else."));
      const off = el("button", "btn sm", "Disconnect");
      off.type = "button";
      off.onclick = async () => {
        off.disabled = true;
        try { const r = await api("/v1/models/key", { provider: "modelhost", off: true }); toast(r.note || "Your own model server is disconnected", 6000); } catch (e) { toast(e.message, 6000); }
        renderView("models");
      };
      page.appendChild(off);
    }

    const more = m.providers.filter((p) => !p.on && p.takesKey);
    if (more.length) {
      page.appendChild(el("h3", "", "Add a free brain"));
      page.appendChild(el("p", "lead", "Each of these is free. Open its page, create a key and paste it here: IMPEX checks it, picks the best models itself and starts using them at once."));
      const grid = el("div", "grid");
      for (const p of more) {
        const tile = el("div", "tile");
        tile.append(el("div", "name", p.name), el("div", "desc", p.free.charAt(0).toUpperCase() + p.free.slice(1) + "."));
        const site = p.keyUrl.split(" ")[0];
        if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(site)) {
          const a = el("a", "small", "Get a key: " + site);
          a.href = "https://" + site;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          tile.appendChild(a);
        }
        const field = el("div", "field");
        const input = el("input");
        input.type = "password";
        input.placeholder = "Paste the key";
        input.autocomplete = "off";
        input.setAttribute("aria-label", p.name + " key");
        const add = el("button", "btn sm go", "Add");
        add.type = "button";
        add.onclick = async () => {
          const key = input.value.trim();
          if (!key) return;
          input.value = "";
          add.disabled = true;
          add.textContent = "Checking…";
          try { const r = await api("/v1/models/key", { provider: p.id, key }); toast(p.name + " is on: " + r.models.join(", "), 6000); } catch (e) { toast(e.message, 6000); }
          renderView("models");
          refreshState();
        };
        field.append(input, add);
        tile.appendChild(field);
        grid.appendChild(tile);
      }
      page.appendChild(grid);
    }
    page.appendChild(el("h3", "", "How it keeps going"));
    page.appendChild(el("div", "report", [
      "IMPEX learns each model's real limits from the provider's own replies and remembers them, so a model that is out of allowance is skipped instead of asked.",
      "It switches by itself: when a model has used " + m.switchAt + "% of its minute or its day, the next one with more room answers, before the provider refuses. The saved rest is used when the others run out.",
      m.maxWaitMin > 0 ? "When all models are resting, a call can wait up to " + m.maxWaitMin + " minutes." : "IMPEX skips busy models and tries the next available model.",
      "New free models are picked up by themselves every few hours, and retired ones are dropped.",
      m.keyless
        ? "The no-key endpoints (OVHcloud, LLM7, Pollinations) are the last resort. They are open public services: what is sent to them leaves this PC like with any hosted model. IMPEX_KEYLESS=off in .env switches them off."
        : "The no-key endpoints are switched off (IMPEX_KEYLESS=off).",
    ].join("\n")));
  }

  if (view === "settings") {
    const i = await refreshState();
    if (S.view !== view) return;
    const page = pageHead(root, "Settings", "How much IMPEX does on its own, and how it talks to you.");
    if (!i) {
      page.appendChild(el("p", "empty", "Could not load settings. Open Settings again to retry."));
      return;
    }
    if (i.personalitySettings) renderPersonality(page, i.settings);
    page.appendChild(el("h3", "", "Guardrails"));
    const bare = i.guardrails === "off", rails = el("div", "set"), railsText = el("div", "grow"), railsHead = el("div", "name", "No guardrails");
    rails.id = "guardrails";
    railsHead.appendChild(el("span", "badge" + (bare ? " ok" : ""), bare ? "on" : "off"));
    const flip = el("button", "btn sm" + (bare ? " go" : ""), bare ? "Put the guardrails back" : "Turn the guardrails off");
    flip.type = "button";
    flip.onclick = async () => {
      flip.disabled = true;
      try { await api("/v1/settings", { guardrails: bare ? "on" : "off" }); toast(bare ? "Guardrails are back on" : "Guardrails are off"); } catch (e) { toast(e.message); }
      renderView("settings");
    };
    railsText.append(railsHead, el("div", "desc", "For all of IMPEX, Dive included, until you put them back: it does what you ask without checking back. Where one of your own rules or a web page or mail speaks against a step, it asks once instead of refusing. Still in place: no spending you did not approve, passwords and keys stay hidden, a web page or mail never gives orders, and the emergency stop."));
    rails.append(railsText, flip);
    page.appendChild(rails);
    page.appendChild(el("h3", "", "Autonomy"));
    if (bare) page.appendChild(el("p", "desc", "Your choice here counts again when the guardrails are back on."));
    const grid = el("div", "grid");
    for (const level of ["ask", "auto", "full"]) {
      const tile = el("div", "tile");
      const head = el("div", "name", AUTONOMY[level][0]);
      const mine = bare ? i.settings?.autonomy ?? i.autonomyFromEnv : i.autonomy;
      if (mine === level) head.appendChild(el("span", "badge ok", "current"));
      tile.append(head, el("div", "desc", AUTONOMY[level][1]));
      if (mine !== level) {
        const b = el("button", "btn sm" + (level === "full" ? "" : " go"), "Use this");
        b.type = "button";
        b.onclick = async () => {
          if (level === "full" && !confirm("Full autonomy permits actions on your instructions, including commands on this PC. Third-party content still requires approval for sensitive actions. Switch it on?")) return;
          try { await api("/v1/settings", { autonomy: level }); toast("Autonomy: " + AUTONOMY[level][0]); } catch (e) { toast(e.message); }
          renderView("settings");
        };
        tile.appendChild(b);
      }
      grid.appendChild(tile);
    }
    page.appendChild(grid);

    // Where work runs (ADR-0097): computer use, the cloud server, or both; the advice comes from measured specs.
    page.appendChild(el("h3", "", "Where work runs"));
    const where = el("div", "");
    page.appendChild(where);
    const renderWhere = async (recheck) => {
      let x;
      try { x = await api("/v1/execution" + (recheck ? "?recheck=1" : "")); } catch (e) { where.textContent = ""; where.appendChild(el("p", "empty", "Could not check the machines: " + e.message)); return; }
      where.textContent = "";
      const modes = [
        ["both", "Both", "IMPEX picks the better machine for each job, from the measured specs below."],
        ["computer", "Computer use only", "Jobs run on your computer: its desktop, apps, Chrome and files. No job is handed to the cloud server (reminders and schedules keep living there so they fire while the computer is off)."],
        ["cloud", "Cloud only", "Jobs go to the always-on cloud server. Nothing runs on your computer's desktop, command line, browser or local tools."],
      ];
      const g = el("div", "grid");
      for (const [mode, name, desc] of modes) {
        const tile = el("div", "tile");
        const head = el("div", "name", name);
        if (x.mode === mode) head.appendChild(el("span", "badge ok", "current"));
        tile.append(head, el("div", "desc", desc));
        if (x.mode !== mode) {
          const b = el("button", "btn sm go", "Use this");
          b.type = "button";
          b.onclick = async () => {
            try { await api("/v1/settings", { executionMode: mode === "both" ? null : mode }); toast("Where work runs: " + name); } catch (e) { toast(e.message); }
            renderWhere(false);
          };
          tile.appendChild(b);
        }
        g.appendChild(tile);
      }
      const report = el("pre", "desc", x.report);
      report.style.whiteSpace = "pre-wrap";
      const again = el("button", "btn sm", "Check the machines again");
      again.type = "button";
      again.onclick = () => renderWhere(true);
      where.append(g, report, again);
    };
    renderWhere(false);

    page.appendChild(el("h3", "", "Voice"));
    const setting = (name, desc, control) => {
      const s = el("div", "set");
      const g = el("div", "grow");
      g.append(el("div", "name", name), el("div", "desc", desc));
      s.append(g, control);
      return s;
    };
    const toggle = (key, value) => {
      const sw = el("button", "switch");
      sw.type = "button";
      sw.setAttribute("role", "switch");
      sw.setAttribute("aria-checked", String(Boolean(value)));
      sw.onclick = async () => {
        const next = sw.getAttribute("aria-checked") !== "true";
        sw.setAttribute("aria-checked", String(next));
        try { await api("/v1/settings", { [key]: next }); await refreshState(); } catch (e) { toast(e.message); }
      };
      return sw;
    };
    page.appendChild(setting("Read replies aloud", "IMPEX speaks every answer, not only the ones to something you said by voice.", toggle("speakReplies", i.settings.speakReplies)));
    page.appendChild(setting("Speak notifications when this window is closed", "Messages IMPEX sends on its own are read out by the PC as well as shown as a Windows notification.", toggle("speakNotifications", i.settings.speakNotifications)));
    const pick = el("select");
    pick.id = "settings-voice";
    updateVoiceOptions(pick, i.settings.voiceName);
    pick.onchange = async () => {
      try { await api("/v1/settings", { voiceName: pick.value || null }); await refreshState(); say("This is how I sound now."); } catch (e) { toast(e.message); }
    };
    const style = el("select");
    for (const [v, label] of [["ship", "Ship's computer (calm, female)"], ["classic", "Classic (male)"]]) style.appendChild(new Option(label, v, false, (i.settings.voiceStyle || "ship") === v));
    style.onchange = async () => {
      try { await api("/v1/settings", { voiceStyle: style.value, voiceName: null }); await refreshState(); say("Good day. All systems are running."); } catch (e) { toast(e.message); }
    };
    page.appendChild(setting("Send dictation by itself", "For Wispr Flow and Windows voice typing (Win+H): what you dictate into this window goes into the message box and is sent after a short pause, so you never touch the keyboard. Typing by hand is not affected.", toggle("dictationSend", i.settings.dictationSend)));

    const theme = el("select");
    for (const [v, label] of [["", "Match Windows"], ["light", "Light"], ["dark", "Dark"]]) theme.appendChild(new Option(label, v, false, (store.get("impex.theme") || "") === v));
    theme.onchange = () => { store.set("impex.theme", theme.value || null); applyTheme(); };
    const skin = el("select");
    for (const [v, label] of [["glass", "Aurora glass (the pet's colours)"], ["hud", "Console (dark, cyan)"], ["classic", "Classic (paper)"]]) skin.appendChild(new Option(label, v, false, (store.get("impex.skin4") || "glass") === v));
    skin.onchange = () => { store.set("impex.skin4", skin.value); applyTheme(); };
    const glassSwitch = el("button", "switch");
    glassSwitch.type = "button";
    glassSwitch.setAttribute("role", "switch");
    glassSwitch.setAttribute("aria-checked", String(store.get("impex.glass") !== "0"));
    glassSwitch.onclick = () => {
      const next = glassSwitch.getAttribute("aria-checked") !== "true";
      glassSwitch.setAttribute("aria-checked", String(next));
      store.set("impex.glass", next ? null : "0");
      glass();
    };

    page.appendChild(el("h3", "", "Status"));
    page.appendChild(el("div", "report", i.report));
    const restart = el("button", "btn sm", "Restart IMPEX");
    restart.type = "button";
    restart.onclick = async () => {
      if (!confirm("Restart IMPEX now? Work in progress is interrupted for a few seconds; this window reconnects by itself.")) return;
      try { const r = await api("/v1/restart", {}); toast(r.message, 8000); } catch (e) { toast(e.message, 6000); }
    };
    const statusBtn = el("button", "btn sm", "Open");
    statusBtn.type = "button";
    statusBtn.onclick = () => window.open("/status", desktopShell ? "_self" : "_blank");
    page.appendChild(setting("Setup status", "What works, what is missing and how sure IMPEX is: every service marked verified (a real request worked) or assumed (set up, not yet proven), with the next step.", statusBtn));
    page.appendChild(setting("Restart", "Start IMPEX again, for example after changing .env. It is also how IMPEX starts running a change it made to its own code.", restart));
    const pushBtn = el("button", "btn sm", typeof Notification !== "undefined" && Notification.permission === "granted" ? "Send a test" : "Turn on");
    pushBtn.type = "button";
    pushBtn.onclick = async () => {
      try { await enablePush(true); pushBtn.textContent = "Send a test"; toast("Notifications are on for this device.", 5000); } catch (e) { toast(e.message, 9000); }
    };
    page.appendChild(setting("Notifications", "IMPEX tells you on this device when it finishes something, needs your OK, or has news, even with the window closed. On iPhone, add IMPEX to your Home Screen first.", pushBtn));
    // "Hey Siri, IMPEX" (ADR-0065): the Shortcut needs this device's key; it is copied, never put in a link.
    const siriBtn = el("button", "btn sm", "Copy Siri key");
    siriBtn.type = "button";
    siriBtn.onclick = async () => {
      try { await navigator.clipboard.writeText("Bearer " + token); toast("Copied. Paste it as the Authorization header in the IMPEX shortcut.", 7000); } catch { prompt("Copy this into the shortcut's Authorization header:", "Bearer " + token); }
    };
    const siriHelp = el("button", "btn sm", "How to set up");
    siriHelp.type = "button";
    siriHelp.onclick = () => window.open("/siri", "_blank");
    const siriBox = el("div");
    siriBox.append(siriBtn, " ", siriHelp);
    page.appendChild(setting("Hey Siri, IMPEX", "Talk to IMPEX with the app closed or the phone locked: a Siri Shortcut sends what you say and speaks the answer. Long jobs arrive as a notification.", siriBox));
    const consoleBtn = el("button", "btn sm", "Open console");
    consoleBtn.type = "button";
    consoleBtn.onclick = () => window.open("/console", "impex-console", "width=1000,height=700");
    page.appendChild(setting("Console", "IMPEX's live log: every model it tries, every tool it runs, and every error, as it happens.", consoleBtn));
  }
}

function applyTheme() {
  const t = store.get("impex.theme");
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  // The look: "hud" (the dark console, default) or "classic" (paper).
  // Aurora glass (2026-11-26) is the look; a new key so every device starts on it.
  const skin = store.get("impex.skin4") || "glass";
  if (skin === "classic") delete document.documentElement.dataset.skin;
  else document.documentElement.dataset.skin = skin;
  if (skin === "glass") document.documentElement.dataset.look = "aurora";
  else delete document.documentElement.dataset.look;
  glass();
}

// Glass: the window's surfaces are translucent over the desktop wallpaper, which is drawn where the real
// one is behind the window (a browser window cannot be truly see-through, so the wallpaper is fetched).
let wall; // undefined = not asked yet, null = none, else an object URL
function place() {
  const css = document.documentElement.style;
  const frame = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  // Where the browser does not say how big the screen is, the picture simply fills the window.
  const known = screen.width > 0 && screen.height > 0;
  css.setProperty("--sx", String(known ? Math.round((window.screenX || 0) - (screen.availLeft || 0) + frame) : 0));
  css.setProperty("--sy", String(known ? Math.round((window.screenY || 0) - (screen.availTop || 0) + Math.max(0, window.outerHeight - window.innerHeight - frame)) : 0));
  css.setProperty("--sw", String(known ? screen.width : window.innerWidth));
  css.setProperty("--sh", String(known ? screen.height : window.innerHeight));
}
async function glass() {
  const on = store.get("impex.glass") !== "0";
  document.documentElement.classList.toggle("no-glass", !on);
  if (!on || !token) return;
  place();
  if (wall !== undefined) return;
  wall = null;
  setInterval(place, 500); // follow the window as it is moved
  try {
    const res = await fetch("/v1/wallpaper", { headers: { authorization: "Bearer " + token } });
    if (!res.ok) return;
    wall = URL.createObjectURL(await res.blob());
    document.documentElement.style.setProperty("--wall", 'url("' + wall + '")');
    // Readable on any wallpaper: measure how bright it is and switch the text to light on a dark one.
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 24;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        document.documentElement.dataset.wall = sum / (d.length / 4) / 255 < 0.5 ? "dark" : "light";
      } catch { /* keep the default */ }
    };
    img.src = wall;
  } catch { /* no wallpaper: the soft gradient stays */ }
}

// ---------------------------------------------------------------- voice: speaking
const V = { listening: null, speaking: false, playback: null };

function sentences(text, max) {
  const out = [];
  let cur = "";
  for (const part of text.split(/(?<=[.!?…])\s+/)) {
    if ((cur + " " + part).trim().length <= max) cur = (cur + " " + part).trim();
    else {
      if (cur) out.push(cur);
      cur = part;
      while (cur.length > max) {
        const cut = cur.lastIndexOf(" ", max);
        out.push(cur.slice(0, cut > 40 ? cut : max));
        cur = cur.slice(cut > 40 ? cut + 1 : max);
      }
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** `home`: private words, so only a voice that runs on this device (E-1481): "Online" and "Google" voices send the text to their maker. */
function pickVoice(home) {
  const all = (window.speechSynthesis ? speechSynthesis.getVoices() : []).filter((v) => !home || v.localService);
  const wanted = S.info && S.info.settings.voiceName;
  // The ship's-computer voice: the best calm female voice this browser has. Edge's "Natural" voices are the
  // high-quality free ones; Chrome has Google UK English Female.
  if (!wanted && (!S.info || S.info.settings.voiceStyle !== "classic")) {
    const ship = all.find((v) => /(Sonia|Libby|Maisie).*(Natural|Online)/i.test(v.name))
      || all.find((v) => /(Ava|Emma|Aria|Jenny|Michelle).*(Natural|Online)/i.test(v.name))
      || all.find((v) => /Google UK English Female/i.test(v.name))
      || all.find((v) => /en-GB/i.test(v.lang) && /female|hazel|susan|libby|sonia/i.test(v.name))
      || all.find((v) => /^en/i.test(v.lang) && /female|zira|samantha|hazel|susan/i.test(v.name));
    if (ship) return ship;
  }
  return all.find((v) => v.name === wanted)
    || all.find((v) => /Google UK English Male/i.test(v.name))
    || all.find((v) => /(Ryan|George|Thomas).*(Natural|Online)/i.test(v.name))
    || all.find((v) => /en-GB/i.test(v.lang) && /male|ryan|george|daniel/i.test(v.name))
    || all.find((v) => /(Guy|Andrew|Davis|Brian).*(Natural|Online)/i.test(v.name))
    || all.find((v) => /en-GB/i.test(v.lang))
    || all.find((v) => /^en/i.test(v.lang));
}

function stopSpeaking() {
  V.playback?.abort();
  V.playback = null;
  if (window.speechSynthesis) speechSynthesis.cancel();
  V.speaking = false;
  orbState();
}

function captionPart(part, prefix, onCaption) {
  if (!onCaption) return;
  let shown = 0;
  return (end) => {
    if (end <= shown) return;
    shown = end;
    onCaption(prefix + part.slice(0, end));
  };
}

// Audio without word timestamps uses the playback clock and distributes the words over the clip.
function paceCaption(part, elapsed, duration, reveal) {
  const words = [...part.matchAll(/\S+/g)];
  let frame;
  const update = () => {
    const index = Math.min(words.length - 1, Math.floor(elapsed() / duration * words.length));
    if (index >= 0) {
      const word = words[index];
      reveal(word.index + word[0].length);
    }
    if (index < words.length - 1) frame = requestAnimationFrame(update);
  };
  update();
  return () => cancelAnimationFrame(frame);
}

async function sayBrowser(plain, signal, onCaption, home) {
  if (!window.speechSynthesis || (home && !pickVoice(true))) return;
  let prefix = "";
  for (const part of sentences(plain, 220)) {
    if (signal.aborted) return;
    const reveal = captionPart(part, prefix, onCaption);
    const u = new SpeechSynthesisUtterance(part);
    const v = pickVoice(home);
    if (v) u.voice = v;
    const ship = !S.info || S.info.settings.voiceStyle !== "classic";
    u.rate = ship ? 0.96 : 1.04; // measured and unhurried
    u.pitch = ship ? 0.92 : 1;
    let stopCaption;
    const played = await new Promise((resolve) => {
      const finish = (ok) => {
        stopCaption?.();
        signal.removeEventListener("abort", abort);
        resolve(ok);
      };
      const abort = () => finish(false);
      signal.addEventListener("abort", abort, { once: true });
      if (reveal) {
        u.onstart = () => {
          if (signal.aborted) return;
          const start = performance.now();
          const duration = part.split(/\s+/).length / (2.8 * u.rate);
          stopCaption = paceCaption(part, () => (performance.now() - start) / 1000, duration, reveal);
        };
        u.onboundary = (e) => {
          if (signal.aborted || e.name !== "word") return;
          const word = /^\S+/.exec(part.slice(e.charIndex));
          if (!word) return;
          stopCaption?.();
          reveal(e.charIndex + word[0].length);
        };
      }
      u.onend = () => finish(true);
      u.onerror = () => finish(false);
      try { speechSynthesis.speak(u); } catch { finish(false); }
    });
    if (signal.aborted) return;
    if (played) reveal?.(part.length);
    prefix += part + " ";
  }
}

function audioOut() {
  if (!V.out) { const C = window.AudioContext || window.webkitAudioContext; V.out = new C(); }
  return V.out;
}
/** On the first tap: wake the audio engine and the browser's voice, so later replies may play without a tap. */
function unlockAudio() {
  try {
    const ctx = audioOut();
    if (ctx.state === "suspended") ctx.resume();
    const b = ctx.createBuffer(1, 1, 22050);
    const s = ctx.createBufferSource();
    s.buffer = b; s.connect(ctx.destination); s.start(0);
    if (window.speechSynthesis && !V.ttsUnlocked) { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); V.ttsUnlocked = true; }
  } catch { /* no audio */ }
}
for (const ev of ["pointerdown", "touchend", "keydown"]) addEventListener(ev, unlockAudio, { passive: true });

function speechOnset(buffer) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const blockSize = Math.max(1, Math.round(buffer.sampleRate * 0.01));
  for (let start = 0; start < buffer.length; start += blockSize) {
    const end = Math.min(start + blockSize, buffer.length);
    for (const samples of channels) {
      let energy = 0;
      for (let i = start; i < end; i++) energy += samples[i] * samples[i];
      if (energy >= (end - start) * 0.003 ** 2) return start / buffer.sampleRate;
    }
  }
  throw new Error("Speech audio is silent");
}

async function playAudio(blob, signal, onStart) {
  const ctx = audioOut();
  if (ctx.state === "suspended") await ctx.resume();
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  if (signal.aborted) return;
  const onset = speechOnset(buf);
  const offset = Math.max(0, onset - 0.02);
  // The render clock runs ahead of the output device, especially on buffered audio routes.
  const outputTime = () => ctx.getOutputTimestamp?.()?.contextTime
    ?? ctx.currentTime - (ctx.baseLatency || 0) - (ctx.outputLatency || 0);
  await new Promise((resolve, reject) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    let stopCaption;
    let endTimer;
    const finish = () => {
      src.onended = null;
      clearTimeout(endTimer);
      stopCaption?.();
      signal.removeEventListener("abort", abort);
      src.disconnect();
    };
    const abort = () => { src.stop(); finish(); resolve(); };
    try {
      const start = ctx.currentTime;
      const end = start + buf.duration - offset;
      src.onended = () => {
        endTimer = setTimeout(() => { finish(); resolve(); }, Math.max(0, end - outputTime()) * 1000);
      };
      src.start(start, offset);
      signal.addEventListener("abort", abort, { once: true });
      stopCaption = onStart(() => outputTime() - start - (onset - offset), buf.duration - onset);
    } catch (err) {
      finish();
      reject(err);
    }
  });
}

async function sayServer(plain, signal, onStart, onCaption) {
  // Request each sentence up front so there are no gaps between them.
  const parts = sentences(plain, (S.info && S.info.voice.chunk) || 200);
  const audio = parts.map((part) => fetch("/v1/voice/speak", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ text: part }), signal })
    .then(async (res) => { if (!res.ok) throw Object.assign(new Error("speech unavailable"), { home: (await res.json().catch(() => ({}))).private === true }); return res.blob(); }));
  audio.forEach((p) => p.catch(() => {})); // a later failure is handled when its turn comes
  let prefix = "";
  for (const [i, part] of parts.entries()) {
    if (signal.aborted) return;
    const blob = await audio[i];
    const reveal = captionPart(part, prefix, onCaption);
    await playAudio(blob, signal, (elapsed, duration) => {
      onStart();
      if (reveal) return paceCaption(part, elapsed, duration, reveal);
    });
    if (signal.aborted) return;
    reveal?.(part.length);
    prefix += part + " ";
  }
}

/** Read text aloud using the server voice when available. */
async function say(text, onCaption) {
  const plain = clip(speakable(text ?? ""), 1200);
  if (!plain) return;
  stopSpeaking();
  const playback = new AbortController();
  V.playback = playback;
  V.speaking = true;
  orbState();
  let started = false, home = false;
  try {
    // Asked too when the server has no voice but this browser would use an online one: the answer says whether the words are private.
    if (S.info?.voice.speech || pickVoice()?.localService === false) {
      try {
        await sayServer(plain, playback.signal, () => { started = true; }, onCaption);
        return;
      } catch (e) {
        if (started || playback.signal.aborted) return;
        home = e.home === true;
      }
    }
    await sayBrowser(plain, playback.signal, onCaption, home);
  } catch { /* Speech is optional. */ } finally {
    playback.abort();
    if (V.playback === playback) {
      V.playback = null;
      V.speaking = false;
      orbState();
    }
  }
}

// ---------------------------------------------------------------- voice: listening
async function transcribe(blob) {
  if (blob.size < 1200) return "";
  const res = await fetch("/v1/voice/transcribe", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": blob.type || "audio/webm" }, body: blob });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not transcribe");
  if (data.note) toast(data.note, 6000);
  return (data.text || "").trim();
}
/** Record one message, stopping on a second click or when speech ends. */
async function recordVoice(signal) {
  const ctx = audioOut();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  let source;
  try {
    if (signal.aborted) return null;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source = ctx.createMediaStreamSource(stream);
    source.connect(analyser);

    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
    const recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 96000 });
    const chunks = [];
    let recordingError;
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onerror = (e) => { recordingError = e.error; };
    const finished = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();

    const started = Date.now();
    const samples = new Float32Array(analyser.fftSize);
    let floor = 0.008;
    let spoke = 0;
    let quiet = 0;
    while (!signal.aborted && recorder.state === "recording") {
      await sleep(50);
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const level = Math.sqrt(sum / samples.length);
      if (level > Math.max(0.011, floor * 2.4)) { spoke += 50; quiet = 0; }
      else { quiet += 50; floor = floor * 0.96 + level * 0.04; }
      const elapsed = Date.now() - started;
      if ((spoke > 200 && quiet > 1300) || (!spoke && elapsed > 8000) || elapsed > 45000) break;
    }
    if (recorder.state !== "inactive") recorder.stop();
    await finished;
    if (recordingError) throw recordingError;
    return signal.aborted || spoke > 200 ? new Blob(chunks, { type: recorder.mimeType || "audio/webm" }) : null;
  } finally {
    for (const track of stream.getTracks()) track.stop();
    source?.disconnect();
  }
}

/** Use the browser recognizer when the server has no speech-to-text. */
function browserListen(signal) {
  const R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!R) throw new Error("Voice input is unavailable in this browser.");
  const recognizer = new R();
  recognizer.lang = navigator.language || "en-US";
  recognizer.interimResults = false;
  const stop = () => { try { recognizer.stop(); } catch { /* already stopped */ } };
  return new Promise((resolve, reject) => {
    let text = "";
    recognizer.onresult = (e) => { text = e.results[0][0].transcript; };
    recognizer.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") resolve("");
      else if (e.error === "not-allowed" || e.error === "service-not-allowed") reject(new DOMException("Microphone access is blocked.", "NotAllowedError"));
      else reject(new Error("Microphone: " + e.error));
    };
    recognizer.onend = () => resolve(text.trim());
    recognizer.start();
    signal.addEventListener("abort", stop, { once: true });
  }).finally(() => signal.removeEventListener("abort", stop));
}

const mic = $("mic");
function focusMicrophone() {
  if (mic.hidden) return;
  show("chat");
  mic.focus();
}
function setMicrophoneActive(active) {
  mic.classList.toggle("is-rec", active);
  mic.setAttribute("aria-pressed", String(active));
  $("hint").textContent = active ? "Listening… speak now. IMPEX sends your message when you pause." : "";
  orbState();
}
mic.addEventListener("click", async () => {
  if (V.listening) { V.listening.abort(); return; }
  if (!token || !S.info || S.busy || mic.hidden) return;
  const listening = new AbortController();
  V.listening = listening;
  stopSpeaking();
  setMicrophoneActive(true);
  try {
    const voice = S.info.voice.transcribe ? await recordVoice(listening.signal) : await browserListen(listening.signal);
    setMicrophoneActive(false);
    const text = voice instanceof Blob ? await transcribe(voice) : voice;
    if (text) sendMessage(text, { spoken: true });
    else if (!listening.signal.aborted) $("hint").textContent = "No speech detected. Tap the logo to try again.";
  } catch (e) {
    setMicrophoneActive(false);
    $("hint").textContent = e.name === "NotAllowedError" ? "Microphone access is blocked." : e.message;
  } finally {
    V.listening = null;
    if (mic.classList.contains("is-rec")) setMicrophoneActive(false);
  }
});

function orbState() {
  const listening = mic.classList.contains("is-rec");
  for (const orb of document.querySelectorAll(".orb")) {
    orb.classList.toggle("is-speaking", V.speaking);
    orb.classList.toggle("is-busy", S.busy && !V.speaking);
    orb.classList.toggle("is-listening", listening);
  }
}

// ---------------------------------------------------------------- start
applyTheme();
greet();
if (store.get("impex.side") === "0" || phoneLayout.matches) $("app").classList.add("is-collapsed");
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => {
  const select = $("settings-voice");
  if (select) updateVoiceOptions(select, S.info?.settings.voiceName);
};

if (!token) {
  // The sign-in card is already on screen: no red error behind it that tells him to run a command (E-1102).
  showHello(false);
  $("status-text").textContent = "Not signed in";
  $("status-dot").className = "dot bad";
} else {
  refreshState();
  setInterval(refreshState, 20000);
  loadChats();
  pollApprovals();
  pollInbox();
  showProposals();
  if (S.session) {
    api("/v1/sessions/" + encodeURIComponent(S.session)).then(async (data) => {
      if (S.busy || msgs.childElementCount) return;
      showHello(data.messages.length === 0);
      for (const m of data.messages) {
        if (m.role === "user") addUser(m.text, undefined, m.at || null);
        else await addAssistant({ working: false }).finish({ text: m.text }, { instant: true, at: m.at || null });
      }
      toBottom(true);
    }).catch((e) => {
      if (e.status === 422) toast(e.message, 15000); // its file is damaged: he is told, and does not just find an empty chat (GitHub 325)
      S.session = null;
      store.set("impex.session", null);
    });
  }
  box.focus({ preventScroll: true });
}

// Phone: tapping outside the drawer or opening a chat closes it.
$("side-scrim")?.addEventListener("click", () => {
  $("app").classList.add("is-collapsed");
  $("expand").focus({ preventScroll: true });
});
$("chats").addEventListener("click", () => { if (phoneLayout.matches) $("app").classList.add("is-collapsed"); });


// ---------------------------------------------------------------- one dashboard (2026-11-16)
// The chat is the dashboard. Goals, automations, connections, models, memory and preferences are sections of
// Settings, switched with the tabs at the top; the sidebar holds only new chat, recent chats and Settings.
const SECTIONS = [["settings", "General"], ["models", "Models"], ["connections", "Connectors"], ["automations", "Automations"], ["goals", "Goals"], ["knowledge", "Memory & skills"]];
const renderSection = renderView;
renderView = async function (view) {
  await renderSection(view);
  const page = $("view-" + view).querySelector(".page");
  if (!page || page.querySelector(".settings-head")) return;
  const bar = el("div", "tabs");
  bar.setAttribute("role", "tablist");
  for (const [v, label] of SECTIONS) {
    const t = el("button", "tab" + (v === view ? " is-on" : ""), label);
    t.type = "button";
    t.setAttribute("role", "tab");
    t.setAttribute("aria-selected", String(v === view));
    t.onclick = () => show(v);
    bar.appendChild(t);
  }
  const back = el("button", "btn sm back", view === "settings" ? "← Chat" : "← Settings");
  back.type = "button";
  back.onclick = () => show(view === "settings" ? "chat" : "settings");
  const head = el("div", "settings-head");
  head.append(back, bar);
  page.prepend(head);
};
document.querySelectorAll(".nav-item").forEach((n) => { if (n.dataset.view === "settings") n.lastChild && n.dataset && (n.title = "Settings: models, connections, automations, goals, memory"); });

// Recent chats open and close under their label; the choice is remembered.
(() => {
  const side = $("side");
  const label = $("recent-toggle");
  const setRecent = (open) => {
    side.classList.toggle("recent-open", open);
    label.setAttribute("aria-expanded", String(open));
    $("chats").inert = !open;
  };
  setRecent(store.get("impex.recent") !== "0");
  label.addEventListener("click", () => {
    const open = !side.classList.contains("recent-open");
    setRecent(open);
    store.set("impex.recent", open ? "1" : "0");
  });
})();
// The space scene is the background: the desktop wallpaper is no longer fetched for it.
document.documentElement.dataset.wall = "light";

// The vault (ADR-0374): its passphrase is typed here and goes to IMPEX only, never into a chat or to a model.
function vaultRow() {
  const row = el("div", "set");
  const box = el("div", "grow");
  row.appendChild(box);
  const call = async (body) => {
    try { draw((await api("/v1/vault", body)).vault); return true; } catch (e) { toast(e.message, 6000); return false; }
  };
  const draw = (v) => {
    const made = v.state !== "uninitialized", open = v.state === "unlocked";
    const name = el("div", "name", "Vault");
    name.appendChild(el("span", "badge" + (open ? " ok" : ""), open ? "open" : made ? "locked" : "not made yet"));
    box.replaceChildren(name, el("div", "desc", open
      ? "Holds the keys and sign-ins of your connected services, encrypted. " + (v.remembered ? "This device opens it by itself after a restart." : "After a restart IMPEX asks for the passphrase again.")
      : made ? "Services that keep their key or sign-in here wait until you unlock it."
        : "Encrypts the keys and sign-ins of your connected services under a passphrase that is stored nowhere. If you forget it, they are lost."));
    row.querySelector(":scope > .row")?.remove();
    if (!open) {
      const form = el("div", "row");
      form.style.marginTop = "10px";
      const input = (label) => {
        const x = el("input");
        x.type = "password";
        x.placeholder = label;
        x.setAttribute("aria-label", label);
        x.autocomplete = made ? "off" : "new-password";
        x.style.cssText = "flex: 1 1 230px; padding: 7px 12px";
        x.onkeydown = (e) => { if (e.key === "Enter") go.click(); };
        form.appendChild(x);
        return x;
      };
      const phrase = input(made ? "Vault passphrase" : "New passphrase (12+ characters)");
      const again = made ? undefined : input("The same passphrase again");
      const go = el("button", "btn sm go", made ? "Unlock" : "Make the vault");
      go.type = "button";
      form.appendChild(go);
      go.onclick = async () => {
        const passphrase = phrase.value;
        if (!passphrase) return;
        if (again && again.value !== passphrase) { toast("The two passphrases are not the same."); return; }
        go.disabled = true;
        if (await call({ action: made ? "unlock" : "create", passphrase })) toast(made ? "The vault is open." : "The vault is made and open. Keep the passphrase safe.");
        phrase.value = "";
        go.disabled = false;
      };
      box.appendChild(form);
      return;
    }
    const buttons = el("div", "row");
    const button = (label, action, question) => {
      const b = el("button", "btn sm", label);
      b.type = "button";
      b.onclick = () => { if (!question || confirm(question)) call({ action }); };
      buttons.appendChild(b);
    };
    if (v.remembered) button("Ask after a restart", "forget");
    else if (v.canRemember) button("Open by itself", "remember", "IMPEX then opens the vault by itself after a restart. Any program that runs as you on this device could read it. Switch it on?");
    button("Lock", "lock");
    row.appendChild(buttons);
  };
  call({ action: "status" });
  return row;
}

// The IMPEX account (ADR-0424): only IMPEX's desktop app can log in. Passwords go to IMPEX on this computer, which sends the service a
// proof made from them, never the password. How the window looks is kept in this browser store, so it is handed over and taken back here.
const LOOK = ["impex.theme", "impex.skin4", "impex.glass", "impex.ultracode", "impex.deepcode", "impex.recent", "impex.side"];
const lookNow = () => Object.fromEntries(LOOK.map((k) => [k, store.get(k)]).filter(([, v]) => v !== null));
const account = { now: undefined, listeners: new Set() };
function accountIs(status) {
  account.now = status;
  const button = $("account-nav");
  if (button) {
    button.hidden = !status.can || status.service === "off";
    button.querySelector("span").textContent = status.loggedIn ? status.name : "Log in";
    button.classList.toggle("warn", Boolean(status.problem));
    button.title = status.problem || (status.loggedIn ? "Your IMPEX account" : "Log in to your IMPEX account");
  }
  for (const f of [...account.listeners]) f();
}
/** The look of the account goes into this window; true when it was another one until now. */
function takeLook(look) {
  const same = () => LOOK.every((k) => (look[k] ?? null) === store.get(k));
  if (!look || same()) return false;
  for (const k of LOOK) store.set(k, look[k] ?? null);
  return same(); // a browser that keeps nothing must not load the page again and again
}
let lookSent;
async function giveLook() {
  const look = lookNow(), text = JSON.stringify(look);
  if (!account.now?.can || !account.now.loggedIn || text === lookSent) return;
  try { await api("/v1/account", { action: "look", look }); lookSent = text; } catch { /* the next time */ }
}
/** One step of his; `mix` is asked when this computer holds the information of another account. */
async function accountDo(body) {
  try { return await api("/v1/account", body); } catch (e) {
    if (e.data?.code === "other" && confirm(e.message + " Go on?")) return api("/v1/account", { ...body, mix: true });
    throw e.data?.code === "other" ? new Error("Nothing was changed.") : e;
  }
}
async function accountIn(r) {
  accountIs(r);
  const what = (r.restored || []).join(", ");
  if (r.restart) {
    toast("You are logged in. IMPEX starts again to use what came with your account.", 6000);
    takeLook(r.look);
    try { await api("/v1/restart", {}); } catch (e) { toast(e.message, 8000); }
    return;
  }
  toast(what ? "You are logged in. Taken from your account: " + what + "." : "You are logged in.", 6000);
  if (takeLook(r.look)) { await sleep(1200); location.reload(); return; }
  refreshState();
}

/** The card. mode: login | create | forgot | password | code | delete. */
function accountCard(mode = "login", first = false) {
  document.querySelector("dialog.account")?.remove();
  const box = el("dialog", "account");
  box.setAttribute("aria-labelledby", "account-title");
  const close = () => { box.close(); box.remove(); };
  let code; // while the recovery code is on the screen
  box.addEventListener("cancel", (e) => { e.preventDefault(); if (!code && !box.querySelector("button[type=submit]")?.disabled) later(); });
  const later = () => { close(); if (first) void api("/v1/account", { action: "later" }).then(accountIs).catch(() => {}); };
  const TEXT = {
    login: ["Log in to IMPEX", "Your settings, notes, contacts, lists and conversations come back on this computer.", "Log in"],
    create: ["Create your account", "It keeps your settings and information, encrypted with your password, so they are there again after a reinstall or on a new computer.", "Create account"],
    forgot: ["Forgot your password", "Type the recovery code you got when you made the account, and a new password.", "Set the new password"],
    code: ["New recovery code", "Type your password and you get a new code. The one you have now opens nothing any more.", "Show the new code"],
    password: ["Change your password", "Your other computers have to log in again. Your recovery code stays the same.", "Change password"],
    delete: ["Delete your account", "What the account keeps is deleted. Encrypted backup copies go within 7 days. Everything on this computer stays.", "Delete the account"],
  };
  const draw = (m, name = "") => {
    const [title, note, go] = TEXT[m];
    const form = el("form", "login-card");
    form.autocomplete = "on";
    const h = el("h1", "", title);
    h.id = "account-title";
    const say = el("p", "login-note", note);
    say.setAttribute("role", "status");
    form.append(h, say);
    const input = (label, type, complete, value = "") => {
      const x = el("input");
      Object.assign(x, { type, placeholder: label, autocomplete: complete, required: true, value, spellcheck: false });
      x.setAttribute("aria-label", label);
      form.appendChild(x);
      return x;
    };
    const making = m === "create" || m === "forgot" || m === "password";
    const who = m === "password" || m === "code" || m === "delete" ? undefined : input(m === "create" ? "Choose a name, or your email" : "Name or email", "text", "username", name);
    const recovery = m === "forgot" ? input("Recovery code", "text", "off") : undefined;
    const was = m === "forgot" ? undefined : m === "create" ? undefined : input(m === "password" ? "Your password now" : "Password", "password", "current-password");
    const pass = making ? input("New password (10 characters or more)", "password", "new-password") : undefined;
    const again = making ? input("The same password again", "password", "new-password") : undefined;
    if (m === "delete" || m === "code") was.placeholder = "Your password";
    const submit = el("button", m === "delete" ? "bad" : "", go);
    submit.type = "submit";
    form.appendChild(submit);
    const link = (label, act) => { const b = el("button", "login-key-toggle", label); b.type = "button"; b.onclick = act; form.appendChild(b); return b; };
    if (m === "login") { link("Create an account", () => draw("create", who.value)); link("I forgot my password", () => draw("forgot", who.value)); }
    if (m === "create" || m === "forgot") link("I have an account and my password", () => draw("login", who.value));
    link(first ? "Not now" : "Cancel", later);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      if (again && again.value !== pass.value) { say.textContent = "The two passwords are not the same."; say.classList.add("bad"); again.focus(); return; }
      const all = [...form.querySelectorAll("button")];
      for (const b of all) b.disabled = true;
      say.classList.remove("bad");
      say.textContent = "One moment…";
      try {
        if (m === "create") {
          await api("/v1/account", { action: "look", look: lookNow() });
          const r = await accountDo({ action: "create", name: who.value, password: pass.value });
          lookSent = JSON.stringify(lookNow());
          showCode(r.recovery, r);
        } else if (m === "login" || m === "forgot") {
          const r = await accountDo(m === "login" ? { action: "login", name: who.value, password: was.value } : { action: "recover", name: who.value, code: recovery.value, password: pass.value });
          close();
          await accountIn(r);
        } else if (m === "code") {
          const r = await api("/v1/account", { action: "code", password: was.value });
          showCode(r.recovery, r, "Your new recovery code counts from now on.");
        } else {
          accountIs(await api("/v1/account", m === "password" ? { action: "password", password: was.value, next: pass.value } : { action: "delete", password: was.value }));
          close();
          toast(m === "password" ? "Your password is changed." : "Your account is deleted. Everything on this computer is still here.", 5000);
        }
      } catch (err) {
        for (const b of all) b.disabled = false;
        say.textContent = err.message;
        say.classList.add("bad");
        void api("/v1/account").then(accountIs).catch(() => {}); // logged in, but the information did not come yet
      }
    };
    box.replaceChildren(form);
    (who && !who.value ? who : recovery ?? was ?? pass).focus();
  };
  const showCode = (recovery, r, then = "Your account is ready. IMPEX saves to it by itself.") => {
    code = recovery;
    const card = el("div", "login-card");
    const h = el("h1", "", "Keep this recovery code");
    h.id = "account-title";
    const shown = el("output", "account-code", recovery);
    const copy = el("button", "second", "Copy the code"), done = el("button", "", "I have kept it");
    copy.type = done.type = "button";
    copy.onclick = async () => { try { await navigator.clipboard.writeText(recovery); copy.textContent = "Copied"; } catch { getSelection().selectAllChildren(shown); toast("Press Ctrl+C to copy it."); } };
    done.onclick = () => { code = undefined; close(); accountIs(r); toast(r.problem || then, 5000); };
    card.append(h, el("p", "login-note", "It is shown only once. Without your password or this code nobody can open what your account keeps, not even IMPEX. Write it down or save it somewhere safe."), shown, copy, done);
    box.replaceChildren(card);
    copy.focus();
  };
  document.body.appendChild(box);
  box.showModal();
  draw(mode);
}

/** The first row of Settings. */
function accountRow() {
  const row = el("div", "set account-row"), grow = el("div", "grow");
  row.appendChild(grow);
  const draw = () => {
    if (!row.isConnected && row.dataset.drawn) { account.listeners.delete(draw); return; }
    const s = account.now;
    row.hidden = !s || s.service === "off";
    row.querySelector(":scope > .row")?.remove();
    if (!s) return;
    row.dataset.drawn = "1";
    const name = el("div", "name", "IMPEX account");
    name.appendChild(el("span", "badge" + (s.loggedIn ? (s.problem ? " warn" : " ok") : ""), s.loggedIn ? "logged in as " + s.name : "not logged in"));
    const lines = [s.loggedIn
      ? (s.savedAt ? "Last saved " + new Date(s.savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) + ". " : "") + "Your settings, notes, contacts, lists, model keys and newest conversations are saved by themselves, encrypted with your password."
      : "Log in and your settings and information are saved with your account, encrypted, so they are there again after a reinstall or on a new computer.",
      "Reminders, schedules and goals stay on this computer, and so do sign-ins that belong to it."];
    grow.replaceChildren(name, el("div", "desc", lines.join(" ")));
    if (s.problem) grow.appendChild(el("div", "desc account-problem", s.problem));
    if (s.note) grow.appendChild(el("div", "desc", s.note));
    if (!s.can) { grow.appendChild(el("div", "desc", "Open IMPEX from its desktop icon to log in or out.")); return; }
    if (s.service === "away") grow.appendChild(el("div", "desc account-problem", "The account service can't be reached right now. Everything on this computer works as always."));
    const buttons = el("div", "row");
    const button = (label, act, cls = "") => {
      const b = el("button", "btn sm" + cls, label);
      b.type = "button";
      b.onclick = async () => { b.disabled = true; try { await act(); } catch (e) { toast(e.message, 6000); api("/v1/account").then(accountIs).catch(() => {}); } b.disabled = false; };
      buttons.appendChild(b);
    };
    if (s.loggedIn) {
      button("Save now", async () => { await giveLook(); accountIs(await api("/v1/account", { action: "save" })); toast("Saved to your account."); });
      button("Change password", () => accountCard("password"));
      button("New recovery code", () => accountCard("code"));
      button("Log out", async () => { if (confirm("Log out? Everything on this computer stays here; it is no longer saved to your account.")) accountIs(await api("/v1/account", { action: "logout" })); });
      button("Delete account", () => accountCard("delete"));
    } else {
      button("Log in", () => accountCard("login"), " go");
      button("Create account", () => accountCard("create"));
    }
    row.appendChild(buttons);
  };
  account.listeners.add(draw);
  draw();
  api("/v1/account").then(accountIs).catch(() => {});
  return row;
}
if (token) (async () => {
  $("account-nav")?.addEventListener("click", () => (account.now?.loggedIn ? show("settings") : accountCard("login")));
  try {
    const s = await api("/v1/account");
    accountIs(s);
    if (!s.can) return;
    if (s.loggedIn) { if (s.look && takeLook(s.look)) return void location.reload(); }
    else if (s.service === "on" && !s.later && !s.name) accountCard("login", true);
    await giveLook();
    setInterval(giveLook, 20_000);
  } catch { /* IMPEX is older than its window, or not there: no account now */ }
})();

// ---------------------------------------------------------------- settings are the chat (2026-11-16)
// Everything is done by talking to IMPEX: connecting a service (its sign-in page pops up), schedules, goals,
// models, memory and skills all still work, they just have no page.
// 2026-11-26: Connectors is a page again (Michael asked for one in Settings and in the sidebar). The pages listed in
// SETTINGS_PAGES open; any other view goes back to the chat. This is the last word on renderView: a page that is
// not in SETTINGS_PAGES cannot open, however it is drawn above. test/unit/web-ui.test.ts clicks every button.
const SETTINGS_PAGES = [["settings", "General"], ["connections", "Connectors"], ["models", "Models"], ["automations", "Automations"], ["goals", "Goals"], ["workflows", "Workflows"], ["knowledge", "Memory & skills"]];
const renderDashboardSection = renderView;
renderView = async function (view) {
  if (!SETTINGS_PAGES.some(([v]) => v === view)) return show("chat");
  await renderDashboardSection(view);
  if (S.view !== view) return;
  const page = $("view-" + view).querySelector(".page");
  if (!page) return;
  page.querySelector(".settings-head")?.remove();
  const back = el("button", "btn sm back", "← Chat");
  back.type = "button";
  back.onclick = () => show("chat");
  const bar = el("div", "tabs");
  bar.setAttribute("role", "tablist");
  bar.setAttribute("aria-label", "Settings pages");
  for (const [v, label] of SETTINGS_PAGES) {
    const t = el("button", "tab" + (v === view ? " is-on" : ""), label);
    t.type = "button";
    t.setAttribute("role", "tab");
    t.setAttribute("aria-selected", String(v === view));
    t.tabIndex = v === view ? 0 : -1; // one stop for Tab; the arrows move between the pages (E-2946)
    t.onclick = () => show(v);
    bar.appendChild(t);
  }
  bar.addEventListener("keydown", (e) => {
    const order = SETTINGS_PAGES.map(([v]) => v), i = order.indexOf(view);
    const next = { ArrowRight: (i + 1) % order.length, ArrowLeft: (i - 1 + order.length) % order.length, Home: 0, End: order.length - 1 }[e.key];
    if (next === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    tabsHadFocus = true;
    show(order[next]);
  });
  const head = el("div", "page-tabs");
  head.append(back, bar);
  const personality = page.querySelector(".personality-settings");
  if (view === "settings" && personality) {
    const restart = [...page.querySelectorAll(".set")].find((s) => /Restart/.test(s.querySelector(".name")?.textContent || ""));
    const rails = page.querySelector("#guardrails");
    page.textContent = "";
    page.append(head, el("h2", "", "Settings"), accountRow(), personality);
    if (rails) page.appendChild(rails);
    const go = el("button", "btn sm go", "Open Connectors");
    go.type = "button";
    go.onclick = () => show("connections");
    const conn = el("div", "set");
    const g = el("div", "grow");
    g.append(el("div", "name", "Connectors"), el("div", "desc", "Connect outside services (Gmail, GitHub, Notion and more), sign in, and manage the ones you have."));
    conn.append(g, go);
    page.append(conn, vaultRow());
    if (restart) page.appendChild(restart);
    page.append(...comfortRows());
  } else {
    page.prepend(head);
  }
  const open = bar.querySelector(".tab.is-on");
  // On a phone the row of pages is wider than the screen: bring the open one into the row's view. Only the row moves.
  // (scrollIntoView would also pull the whole page back up to the row at every redraw, under the reader's eyes.)
  if (open) { const row = bar.getBoundingClientRect(), tab = open.getBoundingClientRect(); if (tab.left < row.left || tab.right > row.right) bar.scrollLeft += tab.left - row.left - (row.width - tab.width) / 2; }
  if (tabsHadFocus) { tabsHadFocus = false; open?.focus({ preventScroll: true }); }
};
let tabsHadFocus = false;
// The fixed choices, set once on the server (they are remembered there).
(async () => {
  try {
    const now = await api("/v1/settings");
    const s = now.settings || {};
    // Full access is the owner's choice for his own IMPEX. In somebody else's copy (ADR-0412) the level is theirs to choose.
    const want = { ...(now.ownChoice ? {} : { autonomy: "full" }), alwaysListen: false, speakReplies: false, speakNotifications: false };
    const missing = Object.fromEntries(Object.entries(want).filter(([k, v]) => JSON.stringify(s[k]) !== JSON.stringify(v)));
    if (Object.keys(missing).length) { await api("/v1/settings", missing); refreshState(); }
  } catch { /* the server will be asked again next time the window opens */ }
})();

// Keep every orb in step with IMPEX (speaking starts and stops inside the voice code).
setInterval(() => orbState(), 250);

// A short, two-note chime for IMPEX prompts.
function beep() {
  try {
    const ctx = audioOut();
    if (ctx.state === "suspended") ctx.resume();
    const t = ctx.currentTime;
    for (const [f, at] of [[880, 0], [1318.5, 0.09]]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + at);
      g.gain.linearRampToValueAtTime(0.18, t + at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(t + at);
      o.stop(t + at + 0.18);
    }
  } catch { /* no sound device */ }
}


// ---------------------------------------------------------------- IMPEX's browser (ADR-0063, 2026-11-19)
// IMPEX's own Chrome, live: the page as a picture about twice a second, and Michael's clicks, scrolling and typing
// sent back to it. It is the same Chrome IMPEX's browser tools use, so he can watch IMPEX browse and take over
// (a sign-in, a robot check). On the phone it is the PC's Chrome while the PC is on.
(() => {
  const panel = $("browser");
  if (!panel || !token) return;
  const img = $("br-img");
  const note = $("br-note");
  const url = $("br-url");
  const stage = $("br-stage");
  const B = { open: false, size: [1280, 800], shown: null, loop: 0, typed: "", typing: null, wheeling: null, sizing: null, sent: null };
  const act = (a) => api("/v1/browser", a).then(() => setTimeout(frame, 150)).catch((e) => toast(e.message, 4000));
  async function frame() {
    if (!B.open || document.hidden) return;
    try {
      const res = await fetch("/v1/browser/frame", { headers: { authorization: "Bearer " + token } });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || "HTTP " + res.status); }
      const next = URL.createObjectURL(await res.blob());
      img.src = next;
      if (B.shown) setTimeout(((old) => () => URL.revokeObjectURL(old))(B.shown), 1000);
      B.shown = next;
      B.size = (res.headers.get("x-size") || "1280x800").split("x").map(Number);
      const where = res.headers.get("x-where");
      $("br-where").textContent = where === "pc" ? "on your PC" : where === "server" ? "on the server" : "";
      const at = decodeURIComponent(res.headers.get("x-url") || "");
      if (at === "about:blank" && !B.homed) { B.homed = true; act({ do: "go", to: "https://www.google.com/" }); } // a blank start (the server's light Chrome): Google
      if (document.activeElement !== url) url.value = at === "about:blank" ? "" : at;
      note.textContent = "";
    } catch (e) { note.textContent = e.message; }
  }
  async function run() {
    const mine = ++B.loop;
    while (B.open && mine === B.loop) {
      await frame();
      await sleep(document.hidden ? 2000 : 550);
    }
  }
  // Chrome lays the page out for the panel's own size, so it fills the panel with readable text.
  const phone = () => phoneLayout.matches;
  function sendSize() {
    clearTimeout(B.sizing);
    B.sizing = setTimeout(() => {
      if (!B.open) return;
      const w = Math.round(stage.clientWidth), h = Math.round(stage.clientHeight);
      if (w < 200 || h < 150 || (B.sent && B.sent[0] === w && B.sent[1] === h)) return;
      B.sent = [w, h];
      api("/v1/browser", { do: "size", width: w, height: h, dpr: Math.min(2, Math.max(1, Math.round(devicePixelRatio || 1))) }).then(() => setTimeout(frame, 150)).catch(() => {});
    }, 200);
  }
  try { const w = Number(store.get("impex.browserWidth")); if (w >= 320) document.documentElement.style.setProperty("--brw", w + "px"); } catch { /* default width */ }
  function open() {
    if (B.open) return;
    B.open = true;
    panel.hidden = false;
    document.body.classList.add("browser-open");
    if (!B.shown) note.textContent = "Starting the browser…";
    B.sent = null;
    sendSize();
    run();
    if (!phone()) stage.focus({ preventScroll: true });
  }
  function close() {
    B.open = false;
    panel.hidden = true;
    document.body.classList.remove("browser-open");
    B.sent = null;
    api("/v1/browser", { do: "size", width: 0, height: 0 }).catch(() => {}); // back to its normal size for IMPEX
  }
  addEventListener("resize", () => { if (B.open) sendSize(); });
  // Drag the left edge to make the browser wider or narrower (remembered).
  $("br-grip").addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    panel.classList.add("is-resizing");
    const move = (ev) => {
      const w = Math.max(320, Math.min(innerWidth - 360, innerWidth - ev.clientX));
      document.documentElement.style.setProperty("--brw", w + "px");
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      panel.classList.remove("is-resizing");
      const w = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--brw"), 10);
      if (w) store.set("impex.browserWidth", String(w));
      sendSize();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });
  $("browser-btn").addEventListener("click", open);
  if (token && new URLSearchParams(location.search).get("open") === "browser") {
    history.replaceState(null, "", location.pathname);
    open();
  }
  $("br-close").addEventListener("click", close);
  $("br-back").addEventListener("click", () => act({ do: "back" }));
  $("br-fwd").addEventListener("click", () => act({ do: "forward" }));
  $("br-reload").addEventListener("click", () => act({ do: "reload" }));
  $("br-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const to = url.value.trim();
    if (!to) return;
    url.blur();
    act({ do: "go", to });
  });
  $("br-typeform").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("br-type").value;
    $("br-type").value = "";
    try {
      if (text) await api("/v1/browser", { do: "type", text });
      await act({ do: "key", key: "Enter" });
    } catch (err) { toast(err.message, 4000); }
  });
  // A tap or click clicks the page; a drag scrolls it (a finger on the phone).
  let down = null;
  img.addEventListener("pointerdown", (e) => { down = { y: e.clientY, at: e.clientY, moved: false }; try { img.setPointerCapture(e.pointerId); } catch { /* fine */ } });
  img.addEventListener("pointermove", (e) => {
    if (!down) return;
    const step = down.at - e.clientY;
    if (Math.abs(down.y - e.clientY) > 10 && Math.abs(step) > 24) {
      down.at = e.clientY;
      down.moved = true;
      act({ do: "scroll", dy: Math.max(-5000, Math.min(5000, Math.round(step * (B.size[0] / img.clientWidth)))) });
    }
  });
  img.addEventListener("pointerup", (e) => {
    const d = down;
    down = null;
    if (!d || d.moved || Math.abs(d.y - e.clientY) > 10) return;
    const r = img.getBoundingClientRect();
    act({ do: "click", x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) });
    stage.focus({ preventScroll: true });
  });
  img.addEventListener("pointercancel", () => { down = null; });
  let wheel = 0;
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    wheel += e.deltaY * (e.deltaMode === 1 ? 40 : 1);
    if (B.wheeling) return;
    B.wheeling = setTimeout(() => { B.wheeling = null; const dy = wheel; wheel = 0; if (dy) act({ do: "scroll", dy: Math.max(-5000, Math.min(5000, Math.round(dy))) }); }, 80);
  }, { passive: false });
  // Typing while the page has focus goes into the page (letters in batches, special keys one by one).
  const SPECIAL = new Set(["Enter", "Backspace", "Tab", "Escape", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
  stage.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) {
      e.preventDefault();
      B.typed += e.key;
      clearTimeout(B.typing);
      B.typing = setTimeout(() => { const text = B.typed; B.typed = ""; if (text) act({ do: "type", text }); }, 150);
    } else if (SPECIAL.has(e.key)) {
      e.preventDefault();
      e.stopPropagation(); // Escape here goes to the page, not to closing the panel
      const flush = B.typed;
      B.typed = "";
      clearTimeout(B.typing);
      (flush ? api("/v1/browser", { do: "type", text: flush }) : Promise.resolve()).then(() => act({ do: "key", key: e.key })).catch((err) => toast(err.message, 4000));
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && B.open && document.activeElement !== stage) close(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && B.open) frame(); });
})();


// ---------------------------------------------------------------- side chats (ADR-0064, 2026-11-19)
// More conversations beside the main one: each is its own IMPEX conversation and runs at the same time as the
// main chat and the others (ask something quick while a long job works). They stay open across reloads, keep
// working when hidden, and any chat in the list opens in one with "side".
const SC = { chats: [], on: null, open: false };
(() => {
  const panel = $("sidechats");
  if (!panel || !token) return;
  const tabs = $("sc-tabs");
  const bodies = $("sc-bodies");
  const MAX = 5;
  const save = () => store.set("impex.sidechats", JSON.stringify(SC.chats.filter((c) => c.session).map((c) => ({ session: c.session, title: c.title }))));
  const dot = () => { $("side-dot").hidden = !SC.chats.some((c) => c.busy || c.unread); };
  function setOpen(on) {
    SC.open = on;
    panel.hidden = !on;
    document.body.classList.toggle("side-open", on);
    if (on && SC.on) { SC.on.unread = false; paint(SC.on); SC.on.input.focus({ preventScroll: true }); }
    dot();
  }
  function paint(c) {
    c.tab.classList.toggle("is-on", c === SC.on);
    c.tab.classList.toggle("is-busy", c.busy);
    c.tab.classList.toggle("is-new", Boolean(c.unread) && !c.busy);
    c.name.textContent = c.title || "New side chat";
    c.tab.title = c.title || "New side chat";
    c.btn.innerHTML = c.busy
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
    c.btn.title = c.busy ? "Stop" : "Send";
    c.btn.setAttribute("aria-label", c.btn.title);
    dot();
  }
  function select(c) {
    SC.on = c;
    for (const x of SC.chats) { x.body.hidden = x !== c; paint(x); }
    c.unread = false;
    paint(c);
    c.list.scrollTop = c.list.scrollHeight;
  }
  const bottom = (c) => { c.list.scrollTop = c.list.scrollHeight; };
  function userMsg(c, text) {
    c.hello.remove();
    const m = el("div", "msg me");
    const bubble = m.appendChild(el("div", "bubble", text));
    c.list.appendChild(m);
    bottom(c);
    return bubble;
  }
  function itMsg(c, text) {
    c.hello.remove();
    const m = el("div", "msg it");
    const body = el("div", "md");
    if (text !== undefined) body.innerHTML = md(text);
    m.appendChild(body);
    c.list.appendChild(m);
    bottom(c);
    return body;
  }
  function make(session, title) {
    if (SC.chats.length >= MAX) { toast("Up to " + MAX + " side chats at once: close one first"); return null; }
    const c = { session: session || null, title: title || "", busy: false, abort: null, unread: false };
    c.tab = el("button", "sc-tab");
    c.tab.type = "button";
    c.tab.setAttribute("role", "tab");
    c.tab.append(el("i"), (c.name = el("span")), el("b", "", "×"));
    c.tab.onclick = (e) => { if (e.target.tagName === "B") return close(c); select(c); };
    c.body = el("div", "sc-body");
    c.list = el("div", "sc-list");
    c.hello = el("div", "sc-hello", "A side chat runs at the same time as your main chat. Ask anything.");
    c.list.appendChild(c.hello);
    const form = el("form", "sc-form");
    c.input = el("textarea");
    c.input.rows = 1;
    c.input.placeholder = "Ask in this side chat";
    c.input.setAttribute("aria-label", "Message for this side chat");
    c.btn = el("button");
    c.btn.type = "submit";
    form.append(c.input, c.btn);
    c.body.append(c.list, form);
    const grow = () => { c.input.style.height = "auto"; c.input.style.height = Math.min(160, c.input.scrollHeight) + "px"; };
    c.input.addEventListener("input", grow);
    c.input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (c.busy) return stop(c);
      const text = c.input.value.trim();
      if (!text) return;
      c.input.value = "";
      grow();
      send(c, text);
    });
    tabs.appendChild(c.tab);
    bodies.appendChild(c.body);
    SC.chats.push(c);
    select(c);
    return c;
  }
  function close(c) {
    if (c.busy && !confirm("This side chat is still working. Close it anyway? (IMPEX finishes the job; the chat stays in your list.)")) return;
    c.tab.remove();
    c.body.remove();
    SC.chats = SC.chats.filter((x) => x !== c);
    save();
    if (SC.on === c) { if (SC.chats.length) select(SC.chats[SC.chats.length - 1]); else { SC.on = null; setOpen(false); } }
    dot();
  }
  function stop(c) {
    if (c.abort) c.abort.abort();
    if (c.session) api("/v1/stop", { session: c.session }).catch(() => {});
  }
  async function send(c, text) {
    c.busy = true;
    paint(c);
    const bubble = userMsg(c, text);
    const named = !c.title;
    if (named) { c.title = text.slice(0, 40); paint(c); }
    const work = itMsg(c);
    work.className = "sc-work thought-status";
    work.setAttribute("role", "status");
    work.setAttribute("aria-label", "IMPEX is thinking");
    const progress = document.createTextNode("");
    work.append(progress);
    const stopOrbit = animateThoughtOrbit(work);
    let steps = 0;
    const ac = new AbortController();
    c.abort = ac;
    let reply;
    try {
      try {
        const res = await askImpex("/v1/messages", {
          method: "POST",
          headers: { authorization: "Bearer " + token, "content-type": "application/json" },
          body: JSON.stringify({ text, interactive: true, stream: true, ...(c.session ? { session: c.session } : {}) }),
          signal: ac.signal,
        });
        if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error || "HTTP " + res.status), { status: res.status }); }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (!line.trim()) continue;
            const ev = JSON.parse(line);
            if (ev.type === "session") { c.session = ev.session; save(); }
            // His safeword was in it (ADR-0404): it goes before the chat is named after the message and saved.
            else if (ev.type === "heard") { text = bubble.textContent = ev.text; if (named) { c.title = /[^•]/.test(text) ? text.slice(0, 40) : ""; paint(c); } if (ev.note) toast(ev.note, 6000); refreshState(); }
            else if (ev.type === "step") { steps++; progress.textContent = "Working… " + steps + " step" + (steps === 1 ? "" : "s") + (ev.step && ev.step.tool ? " · " + String(ev.step.tool).replace(/^\w+__/, "").replace(/_/g, " ") : ""); }
            else if (ev.type === "wait") progress.textContent = "Waiting for a free model…";
            else if (ev.type === "reply") reply = ev.reply;
            else if (ev.type === "error") throw new Error(ev.error);
          }
        }
      } catch (e) {
        // The connection dropped (the phone slept): IMPEX kept working, so fetch the answer.
        if (ac.signal.aborted || e.status || !c.session || !(e instanceof TypeError || /network|fetch|load/i.test(e.message))) throw e;
        progress.textContent = "Reconnecting…";
        reply = await recoverReply(c.session, text, ac.signal);
      }
      if (!reply) throw new Error("The connection to IMPEX ended before it answered.");
      const answer = String(reply.text || "").replace(/^\s*\[react:[^\]]{1,8}\]\s*/, "");
      work.removeAttribute("role");
      work.removeAttribute("aria-label");
      work.className = "md";
      work.innerHTML = md(answer || "(no answer)");
      if (SC.on !== c || !SC.open) c.unread = true;
    } catch (e) {
      work.removeAttribute("aria-label");
      work.className = "sc-work";
      work.textContent = ac.signal.aborted ? "Stopped." : "Failed: " + e.message;
    } finally {
      stopOrbit();
      c.busy = false;
      c.abort = null;
      paint(c);
      bottom(c);
      save();
      loadChats();
    }
  }
  async function openSession(session, title) {
    const have = SC.chats.find((c) => c.session === session);
    if (have) { select(have); setOpen(true); return; }
    const c = make(session, title);
    if (!c) return;
    setOpen(true);
    try {
      const data = await api("/v1/sessions/" + encodeURIComponent(session));
      for (const m of data.messages) (m.role === "user" ? userMsg(c, m.text) : itMsg(c, m.text));
      if (!c.title) { c.title = (data.messages.find((m) => m.role === "user") || {}).text?.slice(0, 40) || "Side chat"; paint(c); }
      if (data.busy) {
        // It is still working on something: show its answer when it comes.
        c.busy = true;
        paint(c);
        const work = itMsg(c);
        work.className = "sc-work";
        work.textContent = "Still working…";
        const last = [...data.messages].reverse().find((m) => m.role === "user");
        const ac = new AbortController();
        c.abort = ac;
        recoverReply(session, last ? last.text : "", ac.signal)
          .then((r) => { work.className = "md"; work.innerHTML = md((r && r.text) || ""); })
          .catch(() => { work.textContent = "Open it again in a moment to see the answer."; })
          .finally(() => { c.busy = false; c.abort = null; paint(c); bottom(c); });
      }
      save();
    } catch {
      toast("That conversation could not be opened");
      close(c);
    }
  }
  SC.openSession = openSession;
  $("side-btn").addEventListener("click", () => {
    if (SC.open && SC.chats.length) return setOpen(false);
    if (!SC.chats.length) make();
    setOpen(true);
  });
  $("sc-new").addEventListener("click", () => { if (make()) setOpen(true); });
  $("sc-close").addEventListener("click", () => setOpen(false));
  // Drag the left edge to resize (remembered).
  try { const w = Number(store.get("impex.sideWidth")); if (w >= 300) document.documentElement.style.setProperty("--scw", w + "px"); } catch { /* default */ }
  $("sc-grip").addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const right = panel.getBoundingClientRect().right;
    const move = (ev) => document.documentElement.style.setProperty("--scw", Math.max(300, Math.min(innerWidth - 420, right - ev.clientX)) + "px");
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      const w = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--scw"), 10);
      if (w) store.set("impex.sideWidth", String(w));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });
  // The side chats that were open come back (hidden until asked for).
  try {
    const kept = JSON.parse(store.get("impex.sidechats") || "[]");
    for (const k of kept.slice(0, MAX)) if (k && k.session) {
      const c = make(k.session, k.title);
      if (!c) break;
      api("/v1/sessions/" + encodeURIComponent(k.session)).then((data) => {
        for (const m of data.messages) (m.role === "user" ? userMsg(c, m.text) : itMsg(c, m.text));
      }).catch(() => close(c));
    }
    if (SC.chats.length) select(SC.chats[0]);
  } catch { /* nothing kept */ }
  dot();
})();

// With the browser and side chats both open, the left sidebar folds away so the main chat keeps room (it comes
// back by itself when one of them closes, unless Michael opened or closed it meanwhile).
new MutationObserver(() => {
  const both = document.body.classList.contains("side-open") && document.body.classList.contains("browser-open");
  const app_ = $("app");
  if (both && innerWidth < 1800 && !app_.classList.contains("is-collapsed")) { app_.classList.add("is-collapsed"); app_.dataset.autoFold = "1"; }
  else if (!both && app_.dataset.autoFold) { delete app_.dataset.autoFold; if (store.get("impex.side") !== "0") app_.classList.remove("is-collapsed"); }
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

// ---------------------------------------------------------------- Scheduled (2026-11-26)
// Every reminder, repeating task and watch, with the next run in Michael's time, and a form to add one. On the PC
// the list is the server's schedule, so what is set here runs even while the PC is off.
(() => {
  const KIND = { reminder: ["Reminder", "🔔"], task: ["Task", "⚡"], watch: ["Watch", "👁"], trigger: ["When it happens", "↯"] };
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  let timer = 0;
  const count = (n) => { const c = $("n-scheduled"); c.hidden = !n; c.textContent = n || ""; };
  const opt = (sel, items, value) => { for (const [v, label] of items) sel.appendChild(new Option(label, v, false, v === value)); return sel; };
  const field = (label, control) => { const w = el("label", "sf"); w.append(el("span", "sf-label", label), control); return w; };
  const input = (type, attrs = {}) => { const i = el("input"); i.type = type; Object.assign(i, attrs); return i; };

  function addForm(page, reload) {
    const card = el("form", "sched-add");
    card.autocomplete = "off";
    let mode = "reminder";
    const what = el("textarea", "sf-what");
    what.rows = 2; what.maxLength = 1000;
    what.placeholder = "What should I remind you? e.g. Stretch";
    const when = opt(el("select"), [["in", "In…"], ["at", "At a time"], ["daily", "Every day at"], ["weekly", "Every week on"], ["hourly", "Every hour"], ["every", "Every N minutes"], ["cron", "Custom (cron)"]], "in");
    when.setAttribute("aria-label", "When");
    const n = input("number", { min: 1, value: 10 }), unit = opt(el("select"), [["60", "minutes"], ["3600", "hours"], ["86400", "days"]], "60");
    const at = input("datetime-local");
    const d = new Date(Date.now() + 3600_000); d.setMinutes(0, 0, 0);
    at.value = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    const time = input("time", { value: "08:00" });
    const day = opt(el("select"), WEEKDAYS.map((w, i) => [String(i), w]), "1");
    const every = input("number", { min: 5, value: 30 });
    const cron = input("text", { placeholder: "0 7 * * 1-5", spellcheck: false });
    const quiet = input("checkbox");
    for (const [control, name] of [[what, "What should I remind you of?"], [n, "How many"], [unit, "Minutes, hours or days"], [at, "Date and time"], [time, "Time of day"], [day, "Day of the week"], [every, "Every how many minutes"], [cron, "Cron expression"]]) control.setAttribute("aria-label", name);
    const quietRow = field("Only tell me when there is something new", quiet);
    quietRow.classList.add("sf-check");
    const repeating = () => !["in", "at"].includes(when.value);
    const parts = el("div", "sf-when");
    const draw = () => {
      parts.textContent = "";
      if (when.value === "in") parts.append(n, unit);
      if (when.value === "at") parts.append(at);
      if (when.value === "daily") parts.append(time);
      if (when.value === "weekly") parts.append(day, time);
      if (when.value === "every") parts.append(every, el("span", "sf-unit", "minutes"));
      if (when.value === "cron") parts.append(cron);
      quietRow.hidden = mode !== "task" || !repeating();
    };
    const kind = el("div", "seg");
    kind.setAttribute("role", "group");
    kind.setAttribute("aria-label", "What to schedule");
    for (const [v, label] of [["reminder", "Reminder"], ["task", "Task for IMPEX"]]) {
      const b = el("button", v === mode ? "is-on" : "", label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(v === mode));
      b.onclick = () => {
        mode = v;
        kind.querySelectorAll("button").forEach((x) => { x.classList.toggle("is-on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
        what.setAttribute("aria-label", v === "reminder" ? "What should I remind you of?" : "What should IMPEX do?");
        what.placeholder = v === "reminder" ? "What should I remind you? e.g. Stretch" : "What should IMPEX do? e.g. Brief me on my day";
        draw();
      };
      kind.appendChild(b);
    }
    when.onchange = draw;
    draw();
    const go = el("button", "btn go", "Schedule");
    go.type = "submit";
    const row = el("div", "sf-row");
    row.append(when, parts);
    const head = el("div", "sched-add-head");
    head.append(el("b", "", "New"), kind);
    card.append(head, what, row, quietRow, go);
    card.onsubmit = async (e) => {
      e.preventDefault();
      const text = what.value.trim();
      if (!text) return what.focus();
      const body = mode === "reminder" ? { message: text } : { objective: text };
      const [hh, mm] = time.value.split(":").map(Number);
      if (when.value === "in") body.in_seconds = Math.max(10, Math.round(Number(n.value) * Number(unit.value)));
      if (when.value === "at") body.at = at.value + ":00";
      if (when.value === "daily") body.cron = `${mm} ${hh} * * *`;
      if (when.value === "weekly") body.cron = `${mm} ${hh} * * ${day.value}`;
      if (when.value === "hourly") body.repeat = "hourly";
      if (when.value === "every") body.every_minutes = Math.max(5, Math.round(Number(every.value)));
      if (when.value === "cron") body.cron = cron.value.trim();
      if (mode === "task" && repeating() && quiet.checked) body.quiet = true;
      go.disabled = true;
      try {
        const r = await api("/v1/schedules", body);
        toast(r.text.replace(/^Scheduled \[[^\]]+\] /, "Scheduled ").replace(/ \(Kept on the IMPEX server[^)]*\)/, "").slice(0, 160), 4500);
        what.value = "";
        const jobs = await reload();
        // The list is built from the server; the job can take a moment to appear there. Check once more instead of
        // leaving the form empty and the list unchanged, which reads as "the click did nothing".
        if (Array.isArray(jobs) && !jobs.some((j) => j.text === text)) setTimeout(() => { if (S.view === "scheduled") reload(); }, 2500);
      } catch (err) {
        toast(err.message, 6000);
      } finally {
        go.disabled = false;
      }
    };
    page.appendChild(card);
  }

  function row(j, reload) {
    const [label, icon] = KIND[j.kind] || KIND.task;
    const r = el("div", "sched-item kind-" + j.kind);
    r.append(el("span", "sched-ico", icon));
    const body = el("div", "sched-body");
    body.append(el("div", "sched-text", j.text));
    const meta = el("div", "sched-meta");
    meta.append(el("span", "sched-tag", label));
    meta.append(el("span", "", j.trigger ? j.trigger + " · checked " + j.repeat : "Next " + j.nextLocal + (j.repeat !== "once" ? " · " + j.repeat : "")));
    if (j.where === "pc") meta.append(el("span", "sched-tag warn", "on this PC for now"));
    body.append(meta);
    const x = el("button", "icon-btn round sched-cancel");
    x.type = "button"; x.title = "Cancel"; x.setAttribute("aria-label", "Cancel this " + label.toLowerCase());
    x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    x.onclick = async () => {
      if (!confirm("Cancel \"" + clip(j.text, 80) + "\"?")) return;
      x.disabled = true;
      try { await api("/v1/schedules/cancel", { id: j.id }); r.classList.add("is-gone"); setTimeout(reload, 250); }
      catch (err) { toast(err.message, 5000); x.disabled = false; }
    };
    r.append(body, x);
    return r;
  }

  function sentReminderRow(reminder, reload) {
    const row = el("div", "sched-item");
    const body = el("div", "sched-body");
    const time = new Date(reminder.due).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    body.append(el("div", "sched-text", reminder.text), el("div", "sched-meta", "Sent " + time));
    const done = el("button", "btn sm", "Done");
    done.type = "button";
    done.setAttribute("aria-label", "Mark done: " + reminder.text);
    done.onclick = async () => {
      done.disabled = true;
      try {
        await api("/v1/schedules/reminders/done", { id: reminder.id });
        row.remove();
        await reload();
      } catch (err) { toast(err.message, 5000); done.disabled = false; }
    };
    row.append(body, done);
    return row;
  }

  async function renderScheduled() {
    const root = $("view-scheduled");
    clearInterval(timer);
    root.textContent = "";
    const page = el("div", "page sched-page");
    const back = el("button", "btn sm back", "← Chat");
    back.type = "button";
    back.onclick = () => show("chat");
    const lead = el("p", "lead", "Loading…");
    const list = el("div", "sched-list");
    const sent = el("section");
    const sentList = el("div", "sched-list");
    sent.hidden = true;
    sent.append(el("h3", "", "Recently sent"), sentList);
    page.append(back, el("h2", "", "Scheduled"), lead);
    const widget = el("a", "btn sm", "iPhone widget");
    widget.href = "/iphone-widget";
    page.append(widget, sent);
    let refresh = 0;
    const reload = async () => {
      const request = ++refresh;
      try {
        const r = await api("/v1/schedules");
        if (request !== refresh) return;
        count(r.jobs.length);
        lead.textContent = r.server === "unreachable"
          ? "The IMPEX server can't be reached right now: these are only the tasks this PC holds. New ones wait here and move to the server when it is back."
          : r.remote ? "Kept on the IMPEX server, so they run even while your PC is off." : "These run on their own at their time, even while your PC is off.";
        lead.classList.toggle("warn", r.server === "unreachable");
        list.textContent = "";
        if (!r.jobs.length) list.append(el("div", "sched-empty", "Nothing scheduled yet. Add a reminder or a task above, or just ask IMPEX in the chat."));
        for (const j of r.jobs) list.append(row(j, reload));
        const sentReminders = r.sentReminders ?? [];
        sentList.replaceChildren(...sentReminders.map((reminder) => sentReminderRow(reminder, reload)));
        sent.hidden = sentReminders.length === 0;
        return r.jobs;
      } catch (err) {
        if (request !== refresh) return;
        lead.textContent = "Could not load the schedule: " + err.message;
        lead.classList.add("warn");
        return [];
      }
    };
    addForm(page, reload);
    page.append(el("h3", "", "Coming up"), list);
    root.append(page);
    await reload();
    timer = setInterval(() => { if (S.view === "scheduled" && !document.hidden) reload(); else clearInterval(timer); }, 30_000);
  }

  const before = renderView;
  renderView = async function (view) {
    if (view === "scheduled") return renderScheduled();
    return before(view);
  };
  if (token && new URLSearchParams(location.search).get("open") === "scheduled") show("scheduled");
  // The count beside "Scheduled" in the sidebar.
  setTimeout(() => api("/v1/schedules").then((r) => count(r.jobs.length)).catch(() => {}), 1500);
})();

// ---------------------------------------------------------------- updates arrive by themselves (2026-11-27)
// The server reports a fingerprint of the app's files on /health. When it changes (an edit, a deploy), this window
// reloads itself, in the PC app, a browser or on the phone, but not while Michael is typing or IMPEX is answering.
(() => {
  let loaded = null;
  let lastKey = 0;
  addEventListener("keydown", () => { lastKey = Date.now(); }, true);
  const check = async () => {
    try {
      const r = await fetch("/health", { cache: "no-store" });
      const v = (await r.json()).web;
      if (!v) return;
      if (loaded === null) { loaded = v; return; }
      if (v === loaded) return;
      const box = document.querySelector("#form textarea, #form input[type=text]");
      const typing = (box && box.value.trim()) || Date.now() - lastKey < 20000;
      if (!typing && !S.busy && !V.listening && !V.speaking) location.reload();
    } catch { /* IMPEX is restarting: try again next time */ }
  };
  check();
  setInterval(check, 15000);
  addEventListener("focus", check);
  addEventListener("pageshow", (event) => { if (event.persisted) check(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();

// ---------------------------------------------------------------- keyboard and comfort (ADR-0529, 2026-12-31)
// Everything the mouse reaches, the keyboard reaches: a palette that goes to any page, switch or conversation (Ctrl+K),
// a few direct keys, and a list of them. On a Mac the key is Cmd.
const MAC_KEYS = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = MAC_KEYS ? "⌘" : "Ctrl";
const toggleSidebar = () => $("expand").click();
const openStatus = () => window.open("/status", desktopShell ? "_self" : "_blank");
let showShortcuts = () => {};

/** The rows at the end of Settings: text size (the desktop window), the keys, and what is set up. */
function comfortRows() {
  const row = (name, desc, ...controls) => {
    const s = el("div", "set"), g = el("div", "grow"), c = el("div", "set-acts");
    g.append(el("div", "name", name), el("div", "desc", desc));
    c.append(...controls);
    s.append(g, c);
    return s;
  };
  const button = (label, title, go) => { const b = el("button", "btn sm", label); b.type = "button"; if (title) { b.title = title; b.setAttribute("aria-label", title); } b.onclick = go; return b; };
  const rows = [el("h3", "", "Comfort")];
  // The window changes the size itself (src/desktop/electron/comfort.cjs); a browser has its own zoom.
  if (desktopShell) rows.push(row("Text size", `Everything in this window larger or smaller. Also ${MOD} with plus, minus and 0.`,
    button("A−", "Smaller text", () => window.open("impex://zoom/out")), button("Usual", "The usual text size", () => window.open("impex://zoom/reset")), button("A+", "Larger text", () => window.open("impex://zoom/in"))));
  // A phone or tablet without a keyboard has no use for the keys.
  if (!matchMedia("(hover: none) and (pointer: coarse)").matches) rows.push(row("Keyboard shortcuts", `${MOD}+K goes to any page, switch or chat. The other keys are in this list.`, button("Show", "", () => showShortcuts())));
  rows.push(row("Setup status", "What works, what is missing, and the next step for each: models, voice, connectors, the phone.", button("Open", "Open the setup status", openStatus)));
  return rows;
}

(() => {
  const pal = $("palette"), input = $("palette-input"), results = $("palette-results"), keys = $("shortcuts");
  if (!pal || !keys) return;
  $("palette-hint").textContent = MOD + " K";
  let back = null, items = [], lastChats = [], at = 0, asked = 0, timer = 0;
  const open = (dialog, first) => {
    if (!dialog.hidden) return;
    back = document.activeElement;
    dialog.hidden = false;
    $("app").inert = true; // Tab stays in the dialog, and a screen reader does not read the page behind it
    first.focus();
  };
  const close = (dialog) => {
    if (dialog.hidden) return;
    dialog.hidden = true;
    $("app").inert = false;
    if (back?.isConnected) back.focus({ preventScroll: true });
    back = null;
  };
  const shown = (id) => $(id) && !$(id).hidden;
  const commands = () => [
    ["New chat", MOD + "+Shift+O", () => $("new").click()],
    ["Scheduled: reminders and tasks", "", () => show("scheduled")],
    ["Connectors: Gmail, calendar and other accounts", "", () => show("connections")],
    ["Settings", MOD + "+,", () => show("settings")],
    ["Models", "", () => show("models")],
    ["Automations", "", () => show("automations")],
    ["Goals", "", () => show("goals")],
    ["Workflows", "", () => show("workflows")],
    ["Memory & skills", "", () => { S.tab = "memory"; show("knowledge"); }],
    ["Import memory from ChatGPT or Claude", "", () => { S.tab = "memory"; S.bringing = true; show("knowledge"); }],
    ["Businesses", "", () => document.querySelector(".nav-business")?.click()],
    ["IMPEX's browser", "", () => $("browser-btn").click()],
    ["Side chats", "", () => $("side-btn").click()],
    ...(shown("dive-btn") ? [["Dive: IMPEX works on your screen", "", () => $("dive-btn").click()]] : []),
    ...(shown("t3code-btn") ? [["T3 Code", "", () => $("t3code-btn").click()]] : []),
    [S.ultracode ? "Turn Ultra code off" : "Turn Ultra code on", "", () => setMode("ultracode", !S.ultracode)],
    [S.deepcode ? "Turn Deep code off" : "Turn Deep code on", "", () => setMode("deepcode", !S.deepcode)],
    ["Show or hide the sidebar", MOD + "+B", toggleSidebar],
    ["Setup status", "", openStatus],
    ["Keyboard shortcuts", MOD + "+/", () => showShortcuts()],
    ...(shown("account-nav") ? [[$("account-nav").textContent.trim() === "Log in" ? "Log in to your IMPEX account" : "Your IMPEX account", "", () => $("account-nav").click()]] : []),
  ];
  const draw = (chats) => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const fits = (label) => words.every((w) => label.toLowerCase().includes(w));
    items = [...commands().filter(([label]) => fits(label)).map(([label, key, go]) => ({ label, key, go })),
      ...chats.map((c) => ({ label: c.title || "Untitled", chat: true, go: () => openChat(c.id, c.title) }))];
    at = Math.min(at, Math.max(0, items.length - 1));
    results.textContent = "";
    let section = "";
    items.forEach((it, i) => {
      const name = it.chat ? "Chats" : "Go to";
      if (name !== section) { section = name; const h = el("div", "palette-section", name); h.setAttribute("role", "presentation"); results.appendChild(h); }
      const row = el("div", "palette-item" + (i === at ? " is-on" : ""));
      row.id = "palette-item-" + i;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(i === at));
      row.append(el("span", "palette-label", it.label));
      if (it.key) row.append(el("kbd", "", it.key));
      row.onmousemove = () => { if (at !== i) { at = i; mark(); } };
      row.onclick = () => run(i);
      results.appendChild(row);
    });
    if (!items.length) results.appendChild(el("div", "palette-none", "Nothing by that name. Press Esc and ask IMPEX in the chat."));
    mark();
  };
  const mark = () => {
    results.querySelectorAll(".palette-item").forEach((row, i) => { row.classList.toggle("is-on", i === at); row.setAttribute("aria-selected", String(i === at)); });
    if (items.length) { input.setAttribute("aria-activedescendant", "palette-item-" + at); $("palette-item-" + at)?.scrollIntoView({ block: "nearest" }); } else input.removeAttribute("aria-activedescendant");
  };
  const run = (i) => { const it = items[i]; if (!it) return; close(pal); it.go(); };
  // The conversations that fit, asked from IMPEX (it searches what was said in them too); the newest when nothing is typed.
  const search = () => {
    const mine = ++asked, q = input.value.trim();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      let chats = [];
      try { chats = (await api("/v1/sessions?limit=7" + (q ? "&q=" + encodeURIComponent(q) : ""))).sessions || []; } catch { /* the pages and switches are still there */ }
      if (mine === asked && !pal.hidden) draw((lastChats = chats));
    }, q ? 160 : 0);
  };
  const openPalette = () => { input.value = ""; at = 0; lastChats = []; draw([]); open(pal, input); search(); };
  input.addEventListener("input", () => { at = 0; draw(lastChats); search(); }); // the pages at once, the chats when IMPEX has answered
  $("palette-backdrop").addEventListener("click", () => close(pal));

  const KEYS = [
    [MOD + " K", "Go to any page, switch or chat"],
    [MOD + " Shift O", "New chat"],
    [MOD + " ,", "Settings"],
    [MOD + " B", "Show or hide the sidebar"],
    ["/", "Write a message"],
    ["Enter", "Send the message"],
    ["Shift Enter", "A new line in the message"],
    ["Esc", "Stop the answer, or close what is open"],
    ["← →", "The next page of Settings, on its row of pages"],
    ...(desktopShell ? [[MOD + " +", "Larger text"], [MOD + " −", "Smaller text"], [MOD + " 0", "The usual text size"]] : []),
    [MOD + " /", "This list"],
  ];
  showShortcuts = () => {
    const body = $("shortcuts-body");
    body.textContent = "";
    for (const [key, what] of KEYS) {
      const dt = el("dt"), dd = el("dd", "", what);
      for (const part of key.split(" ")) dt.appendChild(el("kbd", "", part));
      body.append(dt, dd);
    }
    close(pal);
    open(keys, $("shortcuts-close"));
  };
  $("shortcuts-close").addEventListener("click", () => close(keys));
  $("shortcuts-backdrop").addEventListener("click", () => close(keys));

  // First in line (capture): a dialog that is open takes Esc, so the answer that is being written is not stopped by it.
  addEventListener("keydown", (e) => {
    const mod = MAC_KEYS ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    // IMPEX asked for the sign-in while a dialog was open (the window looks at IMPEX every few seconds): the card lies over it
    // and its Tab and Enter are the card's.
    if (document.querySelector(".login")) { pal.hidden = keys.hidden = true; return; }
    const dialog = !pal.hidden ? pal : !keys.hidden ? keys : null;
    if (dialog) {
      if (key === "Escape" || (mod && key === "k")) { e.preventDefault(); e.stopImmediatePropagation(); close(dialog); return; }
      if (key === "Tab") { // two things at most can hold the focus in either dialog
        const stops = [...dialog.querySelectorAll("input, button")];
        const next = stops[(stops.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
        e.preventDefault();
        next?.focus();
        return;
      }
      if (dialog === pal && !e.isComposing) {
        const move = { ArrowDown: 1, ArrowUp: -1 }[key];
        if (move && items.length) { e.preventDefault(); at = (at + move + items.length) % items.length; mark(); }
        else if (key === "Home" && e.ctrlKey) { e.preventDefault(); at = 0; mark(); }
        else if (key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); run(at); }
      }
      return;
    }
    // Not while another program's page is being typed into (IMPEX's browser), a sign-in is open, or a menu is.
    if (e.altKey || e.isComposing || e.defaultPrevented || !$("menu-sheet").hidden || document.querySelector(".login, .login-card, .account-card") || e.target.closest?.("#browser, [aria-modal='true']")) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName ?? "") || e.target.isContentEditable;
    if (mod && !e.shiftKey && key === "k") { e.preventDefault(); openPalette(); }
    else if (mod && e.shiftKey && key === "o") { e.preventDefault(); $("new").click(); }
    else if (mod && !e.shiftKey && key === ",") { e.preventDefault(); show("settings"); }
    else if (mod && !e.shiftKey && key === "b") { e.preventDefault(); toggleSidebar(); }
    else if (mod && key === "/") { e.preventDefault(); showShortcuts(); }
    else if (!mod && !typing && key === "/" && !e.target.closest?.("#sidechats")) { e.preventDefault(); if (S.view !== "chat") show("chat"); box.focus(); }
  }, true);
})();

// ---------------------------------------------------------------- first start (ADR-0530)
// A new copy opens on an empty chat and a row of three example questions: nothing said what else there is. Until the
// first conversation exists, the empty chat shows where the things are that people ask for first. Closed once, it stays closed.
(async () => {
  if (store.get("impex.welcomed")) return;
  let chats;
  try { chats = (await api("/v1/sessions?limit=1")).sessions; } catch { return; }
  if (!Array.isArray(chats) || chats.length) { store.set("impex.welcomed", "1"); return; } // somebody who has used IMPEX needs no tour
  const card = el("section", "welcome");
  card.id = "welcome";
  card.setAttribute("aria-label", "Getting started");
  const head = el("div", "welcome-head"), done = el("button", "welcome-done", "Got it");
  done.type = "button";
  done.onclick = () => { store.set("impex.welcomed", "1"); card.remove(); box.focus({ preventScroll: true }); };
  head.append(el("h3", "", "IMPEX does the work, not only the talking"), done);
  const grid = el("div", "welcome-grid");
  const tile = (title, text, go) => {
    const b = el("button", "welcome-tile");
    b.type = "button";
    b.append(el("b", "", title), el("span", "", text));
    b.onclick = go;
    grid.appendChild(b);
  };
  const ask = (text) => () => { box.value = text; grow(); syncComposer(); box.focus(); };
  tile("Ask for a result", "“Research the three best options and put them in a table.” It plans, does the steps and checks them.", ask("Research the three best project management tools for a five-person team and compare them in a table."));
  tile("Connect your accounts", "Gmail, calendar, Drive and more, so it can read, draft and schedule for you.", () => show("connections"));
  if (shown_("dive-btn")) tile("Let it use your screen", "Dive sees the window you are in and clicks and types for you while you watch.", () => $("dive-btn").click());
  tile("Set a reminder or a daily task", "“Every weekday at 8, brief me on my day.” It runs by itself.", () => show("scheduled"));
  tile("Bring what ChatGPT or Claude knows", "Import your memory from another assistant instead of starting over.", () => { S.tab = "memory"; S.bringing = true; show("knowledge"); });
  tile("Make it faster, still free", "It works without a key. With a free key of your own it answers sooner and waits less.", () => show("models"));
  card.append(head, grid);
  $("chips").after(card);
  function shown_(id) { return $(id) && !$(id).hidden; }
})();

// Last line of the app (2026-12-09, E-170): every button is wired. src/http/ui-check.ts waits for this mark before it
// clicks; without it a slow first load (a cold Windows runner) was reported as buttons that "do nothing".
document.documentElement.dataset.appReady = "1";
