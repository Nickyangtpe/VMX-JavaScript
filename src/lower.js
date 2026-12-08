import { transformSync } from 'esbuild'
import { parse as acornParse } from 'acorn'
import { obfuscate, ObfuscationError } from './index.js'

/**
 * Desugars common modern syntax constructs that are not natively supported
 * by the core VMX bytecode compiler:
 * 1. Optional chaining and nullish coalescing (via esbuild target es2015)
 * 2. Array spread literals ([...x] -> Array.from(x))
 * 3. Method call spread (obj.fn(...args) -> obj.fn.apply(obj, args))
 * 4. Simple default function parameters (fn(a, b = 1) -> fn(a, b) { if (b === void 0) b = 1; ... })
 * 5. for..of loops (for (const x of iter) -> indexed for-loop with Array.from(iter))
 * 6. for..in loops (for (const k in obj) -> indexed for-loop with Object.keys(obj))
 *
 * @param {string} code
 * @returns {string}
 */
function desugarLabeledLoops(code) {
  let ast
  try {
    ast = acornParse(code, { ecmaVersion: 2021, sourceType: 'module', locations: false, allowHashBang: true })
  } catch {
    return code
  }

  const edits = []
  let uid = 0

  function isLoopOrSwitch(n) {
    return (
      n.type === 'ForStatement' ||
      n.type === 'ForInStatement' ||
      n.type === 'ForOfStatement' ||
      n.type === 'WhileStatement' ||
      n.type === 'DoWhileStatement' ||
      n.type === 'SwitchStatement'
    )
  }

  function isLoop(n) {
    return (
      n.type === 'ForStatement' ||
      n.type === 'ForInStatement' ||
      n.type === 'ForOfStatement' ||
      n.type === 'WhileStatement' ||
      n.type === 'DoWhileStatement'
    )
  }

  function walk(node) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'LabeledStatement' && isLoop(node.body)) {
      const labelName = node.label.name
      const loopNode = node.body
      if (loopNode.body.type === 'BlockStatement') {
        uid++
        const flagVar = '_lbl' + uid
        let usedFlag = false

        // Find break/continue referencing labelName and inner loops/switches
        const innerJumps = []
        const innerContainers = []

        function scan(n, depth) {
          if (!n || typeof n !== 'object') return
          if (
            n.type === 'FunctionDeclaration' ||
            n.type === 'FunctionExpression' ||
            n.type === 'ArrowFunctionExpression'
          ) {
            return // Do not cross function boundary
          }
          if ((n.type === 'BreakStatement' || n.type === 'ContinueStatement') && n.label?.name === labelName) {
            innerJumps.push({ node: n, depth })
            return
          }
          if (isLoopOrSwitch(n) && n !== loopNode) {
            if (depth === 0) innerContainers.push(n)
            for (const k of Object.keys(n)) {
              if (k === 'start' || k === 'end' || k === 'loc') continue
              const v = n[k]
              if (Array.isArray(v)) v.forEach(c => scan(c, depth + 1))
              else if (v && typeof v === 'object') scan(v, depth + 1)
            }
            return
          }
          for (const k of Object.keys(n)) {
            if (k === 'start' || k === 'end' || k === 'loc') continue
            const v = n[k]
            if (Array.isArray(v)) v.forEach(c => scan(c, depth))
            else if (v && typeof v === 'object') scan(v, depth)
          }
        }

        scan(loopNode.body, 0)

        // Only rewrite if all jumps are at depth <= 1 (standard nested loop/switch)
        if (innerJumps.every(j => j.depth <= 1)) {
          // Remove "label:"
          edits.push({ start: node.start, end: loopNode.start, replacement: '' })
          for (const j of innerJumps) {
            const isBreak = j.node.type === 'BreakStatement'
            if (j.depth === 0) {
              edits.push({ start: j.node.start, end: j.node.end, replacement: isBreak ? 'break;' : 'continue;' })
            } else {
              usedFlag = true
              edits.push({
                start: j.node.start,
                end: j.node.end,
                replacement: '{ ' + flagVar + ' = ' + (isBreak ? '2' : '1') + '; break; }'
              })
            }
          }
          if (usedFlag) {
            edits.push({
              start: loopNode.body.start + 1,
              end: loopNode.body.start + 1,
              replacement: ' var ' + flagVar + ' = 0; '
            })
            for (const c of innerContainers) {
              edits.push({
                start: c.end,
                end: c.end,
                replacement: ' if (' + flagVar + ' === 2) break; if (' + flagVar + ' === 1) continue; '
              })
            }
          }
          return
        }
      }
    }
    for (const k of Object.keys(node)) {
      if (k === 'start' || k === 'end' || k === 'loc') continue
      const v = node[k]
      if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') walk(v)
    }
  }

  walk(ast)
  if (edits.length === 0) return code
  edits.sort((a, b) => b.start - a.start)
  let out = code
  for (const e of edits) {
    out = out.slice(0, e.start) + e.replacement + out.slice(e.end)
  }
  return out
}

export function desugarSyntax(code) {
  let pre = desugarLabeledLoops(code)
  let transformed
  try {
    transformed = transformSync(pre, {
      target: 'es2015',
      legalComments: 'none'
    }).code
  } catch {
    transformed = pre
  }

  let ast
  try {
    ast = acornParse(transformed, {
      ecmaVersion: 2021,
      sourceType: 'module',
      locations: false,
      allowHashBang: true
    })
  } catch {
    return transformed
  }

  const edits = []
  let uid = 0

  function walk(node) {
    if (!node || typeof node !== 'object') return

    // 1. Array spread: [...x] -> Array.from(x), [a, ...b, c] -> [].concat([a], Array.from(b), [c])
    if (node.type === 'ArrayExpression') {
      const hasSpread = node.elements.some(el => el && el.type === 'SpreadElement')
      if (hasSpread && !node.elements.some(el => el === null)) {
        if (node.elements.length === 1 && node.elements[0].type === 'SpreadElement') {
          const arg = node.elements[0].argument
          edits.push({
            start: node.start,
            end: node.end,
            replacement: 'Array.from(' + transformed.slice(arg.start, arg.end) + ')'
          })
        } else {
          const chunks = []
          let currentGroup = []
          for (const el of node.elements) {
            if (el.type === 'SpreadElement') {
              if (currentGroup.length > 0) {
                chunks.push('[' + currentGroup.join(', ') + ']')
                currentGroup = []
              }
              chunks.push('Array.from(' + transformed.slice(el.argument.start, el.argument.end) + ')')
            } else {
              currentGroup.push(transformed.slice(el.start, el.end))
            }
          }
          if (currentGroup.length > 0) {
            chunks.push('[' + currentGroup.join(', ') + ']')
          }
          edits.push({
            start: node.start,
            end: node.end,
            replacement: '[].concat(' + chunks.join(', ') + ')'
          })
        }
        return
      }
    }

    // 2. Call spread: obj.fn(a, ...args) -> obj.fn.apply(obj, [].concat([a], Array.from(args)))
    if (node.type === 'CallExpression') {
      const hasSpread = node.arguments.some(a => a && a.type === 'SpreadElement')
      if (hasSpread) {
        const chunks = []
        let currentGroup = []
        for (const arg of node.arguments) {
          if (arg.type === 'SpreadElement') {
            if (currentGroup.length > 0) {
              chunks.push('[' + currentGroup.join(', ') + ']')
              currentGroup = []
            }
            chunks.push('Array.from(' + transformed.slice(arg.argument.start, arg.argument.end) + ')')
          } else {
            currentGroup.push(transformed.slice(arg.start, arg.end))
          }
        }
        if (currentGroup.length > 0) {
          chunks.push('[' + currentGroup.join(', ') + ']')
        }
        const argsArray = chunks.length === 1 && node.arguments.length === 1 && node.arguments[0].type === 'SpreadElement'
          ? chunks[0]
          : '[].concat(' + chunks.join(', ') + ')'

        if (node.callee.type === 'MemberExpression') {
          const objCode = transformed.slice(node.callee.object.start, node.callee.object.end)
          const propCode = transformed.slice(node.callee.property.start, node.callee.property.end)
          const dotOrBracket = node.callee.computed ? '[' + propCode + ']' : '.' + propCode
          edits.push({
            start: node.start,
            end: node.end,
            replacement: objCode + dotOrBracket + '.apply(' + objCode + ', ' + argsArray + ')'
          })
        } else {
          const fnCode = transformed.slice(node.callee.start, node.callee.end)
          edits.push({
            start: node.start,
            end: node.end,
            replacement: fnCode + '.apply(null, ' + argsArray + ')'
          })
        }
        return
      }
    }

    // 3. Default params & Rest params
    if (
      (node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression') &&
      node.body.type === 'BlockStatement' &&
      node.params.length > 0
    ) {
      const defaultParams = []
      const normalParams = []
      let restParam = null
      let supportedParams = true
      for (let idx = 0; idx < node.params.length; idx++) {
        const p = node.params[idx]
        if (p.type === 'AssignmentPattern' && p.left.type === 'Identifier') {
          defaultParams.push({
            name: p.left.name,
            defCode: transformed.slice(p.right.start, p.right.end)
          })
          normalParams.push(p.left.name)
        } else if (p.type === 'Identifier') {
          normalParams.push(p.name)
        } else if (p.type === 'RestElement' && p.argument.type === 'Identifier' && idx === node.params.length - 1) {
          restParam = { name: p.argument.name, index: idx }
        } else {
          supportedParams = false
          break
        }
      }
      if (supportedParams && (defaultParams.length > 0 || restParam !== null)) {
        const firstP = node.params[0]
        const lastP = node.params[node.params.length - 1]
        edits.push({
          start: firstP.start,
          end: lastP.end,
          replacement: normalParams.join(', ')
        })
        const inits = defaultParams.map(dp => 'if (' + dp.name + ' === void 0) ' + dp.name + ' = ' + dp.defCode + ';')
        if (restParam !== null) {
          inits.push('var ' + restParam.name + ' = Array.prototype.slice.call(arguments, ' + restParam.index + ');')
        }
        edits.push({
          start: node.body.start + 1,
          end: node.body.start + 1,
          replacement: ' ' + inits.join(' ') + ' '
        })
      }
    }

    // 4. For-in: for (const k in obj) -> for (var _k = 0, _keys = Object.keys(obj); ...)
    if (node.type === 'ForInStatement') {
      uid++
      const keysVar = '_keys' + uid
      const iVar = '_k' + uid
      const rightCode = transformed.slice(node.right.start, node.right.end)
      const left = node.left
      let leftAssign = ''
      if (left.type === 'VariableDeclaration') {
        const decl = left.declarations[0]
        leftAssign = left.kind + ' ' + decl.id.name + ' = ' + keysVar + '[' + iVar + ']; '
      } else if (left.type === 'Identifier') {
        leftAssign = left.name + ' = ' + keysVar + '[' + iVar + ']; '
      }
      const body = node.body
      const bodyInner =
        body.type === 'BlockStatement'
          ? transformed.slice(body.start + 1, body.end - 1)
          : transformed.slice(body.start, body.end)
      const rep =
        'for (var ' +
        iVar +
        ' = 0, ' +
        keysVar +
        ' = Object.keys(' +
        rightCode +
        '); ' +
        iVar +
        ' < ' +
        keysVar +
        '.length; ' +
        iVar +
        '++) { ' +
        leftAssign +
        bodyInner +
        ' }'
      edits.push({ start: node.start, end: node.end, replacement: rep })
    }

    // 5. For-of: for (const x of iter) -> for (var _i = 0, _arr = Array.from(iter); ...)
    if (node.type === 'ForOfStatement' && !node.await) {
      uid++
      const iVar = '_i' + uid
      const arrVar = '_arr' + uid
      const rightCode = transformed.slice(node.right.start, node.right.end)
      const left = node.left
      let leftAssign = ''
      if (left.type === 'VariableDeclaration') {
        const decl = left.declarations[0]
        if (decl.id.type === 'Identifier') {
          leftAssign = left.kind + ' ' + decl.id.name + ' = ' + arrVar + '[' + iVar + ']; '
        } else if (decl.id.type === 'ArrayPattern') {
          const assignments = decl.id.elements
            .map((el, idx) => {
              const name = el ? el.name : '_unused' + idx
              return name + ' = ' + arrVar + '[' + iVar + '][' + idx + ']'
            })
            .join(', ')
          leftAssign = left.kind + ' ' + assignments + '; '
        }
      } else if (left.type === 'Identifier') {
        leftAssign = left.name + ' = ' + arrVar + '[' + iVar + ']; '
      }
      const body = node.body
      const bodyInner =
        body.type === 'BlockStatement'
          ? transformed.slice(body.start + 1, body.end - 1)
          : transformed.slice(body.start, body.end)
      const rep =
        'for (var ' +
        iVar +
        ' = 0, ' +
        arrVar +
        ' = Array.from(' +
        rightCode +
        '); ' +
        iVar +
        ' < ' +
        arrVar +
        '.length; ' +
        iVar +
        '++) { ' +
        leftAssign +
        bodyInner +
        ' }'
      edits.push({ start: node.start, end: node.end, replacement: rep })
    }

    for (const k of Object.keys(node)) {
      if (k === 'start' || k === 'end' || k === 'loc') continue
      const v = node[k]
      if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') walk(v)
    }
  }

  walk(ast)
  edits.sort((a, b) => b.start - a.start)
  let out = transformed
  for (const e of edits) {
    out = out.slice(0, e.start) + e.replacement + out.slice(e.end)
  }
  return out
}

/**
 * Obfuscates JavaScript code. If whole-program VM compilation succeeds,
 * returns the full VM artifact. If modern unsupported constructs (like async/await,
 * classes, or top-level ESM) are present, it falls back to function-level
 * partial VM virtualization: sync functions are extracted, compiled to VM,
 * and seamlessly rebound in-place.
 *
 * @param {string} source
 * @param {object} options
 * @returns {{ ok: boolean, code: string, mode: 'full' | 'partial' | 'skipped', stats?: object }}
 */
export function protectProgram(source, options = {}) {
  const vmxOpts = { ...options }

  // 1. Try whole-program protection first with full desugaring
  const desugared = desugarSyntax(source)
  try {
    const res = obfuscate(desugared, vmxOpts)
    return { ok: true, code: res.code, mode: 'full', stats: res.stats }
  } catch (err) {
    if (!(err instanceof ObfuscationError) && !(err && err.name === 'ObfuscationError')) {
      // Syntax error or parsing issue
    }
  }

  // 2. Function-level Partial VM Virtualization
  let ast
  try {
    ast = acornParse(source, {
      ecmaVersion: 2021,
      sourceType: 'module',
      locations: false,
      allowHashBang: true
    })
  } catch (parseErr) {
    return { ok: false, code: source, mode: 'skipped', reason: parseErr.message }
  }

  function collectPatternNames(pattern, out) {
    if (!pattern || typeof pattern !== 'object') return
    if (pattern.type === 'Identifier') {
      out.add(pattern.name)
    } else if (pattern.type === 'ObjectPattern') {
      for (const prop of pattern.properties) {
        if (prop.type === 'Property') collectPatternNames(prop.value, out)
        else if (prop.type === 'RestElement') collectPatternNames(prop.argument, out)
      }
    } else if (pattern.type === 'ArrayPattern') {
      for (const el of pattern.elements) {
        if (el) collectPatternNames(el, out)
      }
    } else if (pattern.type === 'RestElement') {
      collectPatternNames(pattern.argument, out)
    } else if (pattern.type === 'AssignmentPattern') {
      collectPatternNames(pattern.left, out)
    }
  }

  function collectVarAndFnHoisted(node, out) {
    if (!node || typeof node !== 'object') return
    if (
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'ClassDeclaration' ||
      node.type === 'ClassExpression'
    ) {
      return
    }
    if (node.type === 'FunctionDeclaration') {
      if (node.id?.name) out.add(node.id.name)
      return
    }
    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
      for (const d of node.declarations) collectPatternNames(d.id, out)
      return
    }
    for (const k of Object.keys(node)) {
      if (k === 'start' || k === 'end' || k === 'loc') continue
      const v = node[k]
      if (Array.isArray(v)) v.forEach(c => collectVarAndFnHoisted(c, out))
      else if (v && typeof v === 'object') collectVarAndFnHoisted(v, out)
    }
  }

  function collectDirectLexicalNames(stmts, out) {
    if (!Array.isArray(stmts)) return
    for (const st of stmts) {
      if (!st || typeof st !== 'object') continue
      if (st.type === 'VariableDeclaration' && st.kind !== 'var') {
        for (const d of st.declarations) collectPatternNames(d.id, out)
      } else if (st.type === 'FunctionDeclaration' || st.type === 'ClassDeclaration') {
        if (st.id?.name) out.add(st.id.name)
      } else if (st.type === 'ImportDeclaration') {
        for (const sp of st.specifiers) {
          if (sp.local?.name) out.add(sp.local.name)
        }
      }
    }
  }

  function collectReferencedNames(node, out) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'Identifier') {
      out.add(node.name)
      return
    }
    if (node.type === 'MemberExpression') {
      collectReferencedNames(node.object, out)
      if (node.computed) collectReferencedNames(node.property, out)
      return
    }
    if (node.type === 'Property') {
      if (node.computed) collectReferencedNames(node.key, out)
      collectReferencedNames(node.value, out)
      return
    }
    if (node.type === 'MethodDefinition' || node.type === 'PropertyDefinition') {
      if (node.computed) collectReferencedNames(node.key, out)
      collectReferencedNames(node.value, out)
      return
    }
    if (node.type === 'LabeledStatement') {
      collectReferencedNames(node.body, out)
      return
    }
    if (node.type === 'BreakStatement' || node.type === 'ContinueStatement') {
      return
    }
    for (const k of Object.keys(node)) {
      if (k === 'start' || k === 'end' || k === 'loc') continue
      const v = node[k]
      if (Array.isArray(v)) v.forEach(c => collectReferencedNames(c, out))
      else if (v && typeof v === 'object') collectReferencedNames(v, out)
    }
  }

  // Collect top-level or scoped synchronous function declarations (non-overlapping)
  const candidateFns = []
  function findFunctions(node, enclosingNames) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'FunctionDeclaration' && !node.async && !node.generator && node.id?.name) {
      candidateFns.push({ node, enclosingNames })
      // Do not recurse into nested candidate functions to prevent overlapping range replacement
      return
    }

    let nextNames = enclosingNames
    if (node.type === 'Program') {
      nextNames = new Set(enclosingNames)
      collectVarAndFnHoisted(node, nextNames)
      collectDirectLexicalNames(node.body, nextNames)
    } else if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression'
    ) {
      nextNames = new Set(enclosingNames)
      if (node.id?.name) nextNames.add(node.id.name)
      for (const p of node.params) collectPatternNames(p, nextNames)
      if (node.body?.type === 'BlockStatement') {
        collectVarAndFnHoisted(node.body, nextNames)
        collectDirectLexicalNames(node.body.body, nextNames)
      }
    } else if (node.type === 'BlockStatement') {
      nextNames = new Set(enclosingNames)
      collectDirectLexicalNames(node.body, nextNames)
    } else if (
      (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement') &&
      (node.init?.type === 'VariableDeclaration' || node.left?.type === 'VariableDeclaration')
    ) {
      const decl = node.init || node.left
      if (decl.kind !== 'var') {
        nextNames = new Set(enclosingNames)
        for (const d of decl.declarations) collectPatternNames(d.id, nextNames)
      }
    } else if (node.type === 'CatchClause' && node.param) {
      nextNames = new Set(enclosingNames)
      collectPatternNames(node.param, nextNames)
    }

    for (const k of Object.keys(node)) {
      if (k === 'start' || k === 'end' || k === 'loc') continue
      const v = node[k]
      if (Array.isArray(v)) v.forEach(c => findFunctions(c, nextNames))
      else if (v && typeof v === 'object') findFunctions(v, nextNames)
    }
  }
  findFunctions(ast, new Set())

  if (candidateFns.length === 0) {
    return { ok: true, code: desugared, mode: 'skipped' }
  }

  const edits = []
  const placeholders = []
  let protectedCount = 0
  let cacheId = 0

  for (const { node: fnNode, enclosingNames } of candidateFns) {
    const fnSrc = source.slice(fnNode.start, fnNode.end)
    const desugaredFn = desugarSyntax(fnSrc)
    const referenced = new Set()
    collectReferencedNames(fnNode, referenced)
    const bridgeNames = [...referenced].filter(n => enclosingNames.has(n))
    const bridgeExpr = bridgeNames.length
      ? `function(__k,__v,__s,__m){switch(__k){${bridgeNames
          .map(n => `case ${JSON.stringify(n)}:return __s?(${n}=__v):${n};`)
          .join('')}default:return __m}}`
      : 'null'
    try {
      const fnName = fnNode.id.name
      const res = obfuscate(desugaredFn, {
        ...vmxOpts,
        stripTopLevel: false,
        bridgeFactory: true,
        exportName: fnName
      })
      const idx = cacheId++
      const varName = `_$${idx}`
      const ph = `__VMX_PH_${idx}__`
      placeholders.push({ ph, code: res.code })
      edits.push({
        start: fnNode.start,
        end: fnNode.end,
        replacement: `var ${varName};function ${fnName}(){return(${varName}||(${varName}=${ph}(${bridgeExpr}))).apply(this,arguments)}`
      })
      protectedCount++
    } catch {
      // If an individual function contains unsupported constructs, leave it untouched
    }
  }

  if (protectedCount === 0) {
    let minSkipped = desugared
    try {
      minSkipped = transformSync(desugared, {
        minify: true,
        legalComments: 'none',
        target: 'es2020'
      }).code.trim()
    } catch {}
    return { ok: true, code: minSkipped, mode: 'skipped' }
  }

  edits.sort((a, b) => b.start - a.start)
  let out = source
  for (const e of edits) {
    out = out.slice(0, e.start) + e.replacement + out.slice(e.end)
  }

  try {
    out = transformSync(out, {
      minify: true,
      legalComments: 'none',
      target: 'es2020'
    }).code.trim()
  } catch {
    out = out.replace(/[\r\n]+/g, ' ').trim()
  }

  for (const { ph, code } of placeholders) {
    out = out.replace(ph, () => code)
  }

  return {
    ok: true,
    code: out,
    mode: 'partial',
    stats: { functionsProtected: protectedCount, totalCandidates: candidateFns.length }
  }
}
