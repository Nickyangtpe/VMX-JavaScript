import test from 'node:test'
import { same } from './helpers.js'

const cases = [
  `var out=[]; function f(n){ try { if(n) return 1; out.push('after') } finally { out.push('f') } return 2 } result=[f(0),f(1),out]`,
  `var out=[]; function f(){ try { try { return 1 } finally { out.push('inner') } } finally { out.push('outer') } } result=[f(),out]`,
  `var out=[]; function f(){ try { try { return 1 } finally { return 2 } } finally { out.push('outer') } } result=[f(),out]`,
  `var out=[]; for(var i=0;i<3;i++){ try { if(i===1) continue; if(i===2) break; out.push(i) } finally { out.push('f'+i) } } result=out`,
  `var out=[]; try { try { throw 'a' } catch(e){throw 'b'} finally {out.push('inner')} } catch(e){out.push(e)} finally {out.push('outer')} result=out`,
  `var out=[]; try { try { throw 'a' } finally {out.push('inner')} } catch(e){out.push(e)} finally {out.push('outer')} result=out`,
  `var out=[]; try { for(var i=0;i<3;i++){ if(i===1) continue; out.push(i) } throw 'caught' } catch(e){out.push(e)} result=out`,
  `var out=[]; try { while(true){break} throw 'caught' } catch(e){out.push(e)} result=out`,
  `var out=[]; for(var i=0;i<3;i++){try { out.push(i) } finally { if(i===1) break }} result=out`,
  `var out=[]; try { for(var i=0;i<2;i++){try {out.push(i)} finally {out.push('f')}} throw 'caught' } catch(e){out.push(e)} finally {out.push('last')} result=out`,
  `var x=1; try { let x=2; throw 3 } catch(e){result=[x,e]}`,
  `try { throw 1 } catch {} result=2`,
  `function f(){ try {} finally { var n=3 } return n } result=f()`,
  `var out=[]; function f(){try {throw 1} catch(e){return e} finally {out.push('f')}} result=[f(),out]`,
  `var out=[]; function f(){try {return 1} finally {throw 'overridden'}} try{f()}catch(e){result=e}`,
  `result=[NaN, Infinity, -Infinity, -0, undefined]`,
  `function outer(){ function inner(n){ if(n>0){ const mount=()=>inner(n-1); return mount()+n } return 0 } return inner(3) } result=outer()`,
  `function outer(){ function even(n){ return n===0?true:odd(n-1) } function odd(n){ return n===0?false:even(n-1) } return [even(4),odd(4),even(3),odd(3)] } result=outer()`
]

for (const source of cases) test(source, () => same(source))
