import { OP, binIndex, unIndex } from './opcodes.js'
import { hasUseStrict, ObfuscationError } from './parser.js'

const unsupported = (node, message) => {
  throw new ObfuscationError('UNSUPPORTED_SYNTAX', message, node?.loc?.start)
}

function collectChildRefs(node, out, inChild = false) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) collectChildRefs(node[i], out, inChild)
    return
  }
  if (inChild && node.type === 'Identifier') out.add(node.name)
  const nextChild = inChild
    || node.type === 'FunctionDeclaration'
    || node.type === 'FunctionExpression'
    || node.type === 'ArrowFunctionExpression'
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue
    collectChildRefs(node[key], out, nextChild)
  }
}

export class Compiler {
  constructor(ast, options = {}) {
    this.ast = ast
    this.stripTopLevel = options.stripTopLevel === true
    this.binMap = options.binMap || null
    this.unMap = options.unMap || null
    this.protos = []
    this.consts = []
    this.constMap = new Map()
    this.ctx = null
    this.scopes = []
    this.nextSym = (Math.floor(Math.random() * 0x3fffffff) + 1) >>> 0
  }

  binOp(op) {
    const idx = binIndex(op)
    return this.binMap ? this.binMap[idx] : idx
  }

  unOp(op) {
    const idx = unIndex(op)
    return this.unMap ? this.unMap[idx] : idx
  }

  pushScope() {
    this.scopes.push(new Map())
  }

  popScope() {
    this.scopes.pop()
  }

  sym() {
    const id = this.nextSym
    this.nextSym = (this.nextSym + Math.floor(Math.random() * 251) + 1) >>> 0
    return this.addConst({ t: 'i', v: id }, `i:${id}`)
  }

  bindLocal(name) {
    if (name === 'arguments') return this.str(name)
    const top = this.scopes[this.scopes.length - 1]
    if (!top) return this.str(name)
    if (top.has(name)) return top.get(name)
    if (this.ctx?.allowSlots && !this.ctx.captured.has(name)) {
      const ref = { slot: this.ctx.slotCount++ }
      top.set(name, ref)
      return ref
    }
    const ref = this.sym()
    top.set(name, ref)
    return ref
  }

  emitVarOp(slotOp, envOp, ref, ...extra) {
    if (typeof ref === 'object') this.emit(slotOp, ref.slot, ...extra)
    else this.emit(envOp, ref, ...extra)
  }

  varRef(name) {
    if (name === 'arguments') return this.str(name)
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i].has(name)) return this.scopes[i].get(name)
    }
    return this.str(name)
  }

  addConst(entry, key) {
    const id = key ?? JSON.stringify(entry)
    if (this.constMap.has(id)) return this.constMap.get(id)
    const index = this.consts.length
    this.consts.push(entry)
    this.constMap.set(id, index)
    return index
  }

  str(value) {
    return this.addConst({ t: 's', v: value }, `s:${value}`)
  }

  num(value) {
    if (Object.is(value, -0)) return this.addConst({ t: 'n', v: -0 }, 'n:-0')
    return this.addConst({ t: 'n', v: value }, `n:${value}`)
  }

  regex(source, flags) {
    return this.addConst({ t: 'r', s: source, f: flags }, `r:${flags}:${source}`)
  }

  emit(...words) {
    this.ctx.proto.code.push(...words)
  }

  jump(op) {
    const at = this.ctx.proto.code.length
    this.ctx.proto.code.push(op, 0)
    return at + 1
  }

  patch(at, target) {
    this.ctx.proto.code[at] = target
  }

  mark() {
    return this.ctx.proto.code.length
  }

  compile() {
    const strict = hasUseStrict(this.ast.body)
    this.protos.push({ code: [], params: [], strict, arrow: false, self: -1, name: -1 })
    this.ctx = { proto: this.protos[0], depth: 0, handlers: 0, labels: [], finallys: [], strict }
    this.pushScope()
    this.hoistVars(this.ast.body, this.stripTopLevel)
    this.hoistBlock(this.ast.body, this.stripTopLevel)
    for (const statement of this.ast.body) this.stmt(statement)
    this.popScope()
    this.emit(OP.PUSH_UNDEF, OP.RETURN)
    return { protos: this.protos, consts: this.consts, main: 0 }
  }

  // -- hoisting ------------------------------------------------------------

  collectVars(statements, out) {
    for (const node of statements) {
      if (!node) continue
      switch (node.type) {
        case 'VariableDeclaration':
          if (node.kind === 'var') for (const d of node.declarations) out.add(d.id.name)
          break
        case 'BlockStatement':
          this.collectVars(node.body, out)
          break
        case 'IfStatement':
          this.collectVars([node.consequent, node.alternate], out)
          break
        case 'WhileStatement':
        case 'DoWhileStatement':
          this.collectVars([node.body], out)
          break
        case 'ForStatement':
          if (node.init?.type === 'VariableDeclaration' && node.init.kind === 'var') {
            for (const d of node.init.declarations) out.add(d.id.name)
          }
          this.collectVars([node.body], out)
          break
        case 'SwitchStatement':
          for (const c of node.cases) this.collectVars(c.consequent, out)
          break
        case 'TryStatement':
          this.collectVars([node.block, node.handler?.body, node.finalizer], out)
          break
      }
    }
  }

  hoistVars(statements, isLocal = false) {
    const names = new Set()
    this.collectVars(statements, names)
    for (const name of names) {
      const ref = isLocal ? this.bindLocal(name) : this.str(name)
      this.emitVarOp(OP.DECLARE_SLOT, OP.DECLARE, ref, 0)
    }
  }

  hoistBlock(statements, isLocal = false) {
    for (const node of statements) {
      if (node.type === 'VariableDeclaration' && node.kind !== 'var') {
        const kind = node.kind === 'const' ? 2 : 1
        for (const d of node.declarations) {
          const ref = this.bindLocal(d.id.name)
          this.emitVarOp(OP.DECLARE_SLOT, OP.DECLARE, ref, kind)
        }
      }
    }
    const funcs = []
    for (const node of statements) {
      if (node.type === 'FunctionDeclaration') {
        const ref = isLocal ? this.bindLocal(node.id.name) : this.str(node.id.name)
        funcs.push([node, ref])
      }
    }
    for (const [node, ref] of funcs) {
      const index = this.compileFunction(node, false)
      this.emitVarOp(OP.DECLARE_FUNC_SLOT, OP.DECLARE_FUNC, ref, index)
    }
  }

  compileBlock(statements, root) {
    if (!root) {
      this.emit(OP.PUSH_ENV)
      this.ctx.depth++
      this.pushScope()
    }
    this.hoistBlock(statements, !root)
    for (const statement of statements) this.stmt(statement)
    if (!root) {
      this.popScope()
      this.emit(OP.POP_ENV)
      this.ctx.depth--
    }
  }

  compileFunction(node, expression) {
    const body = node.body
    const strict = this.ctx.strict || (body.type === 'BlockStatement' && hasUseStrict(body.body))
    const captured = new Set()
    collectChildRefs(body, captured, false)
    const proto = {
      code: [],
      params: [],
      strict,
      arrow: node.type === 'ArrowFunctionExpression',
      self: -1,
      name: node.id ? this.str(node.id.name) : -1
    }
    const index = this.protos.length
    this.protos.push(proto)
    const parent = this.ctx
    this.ctx = { proto, depth: 0, handlers: 0, labels: [], finallys: [], strict, allowSlots: true, slotCount: 0, captured }
    this.pushScope()
    proto.params = node.params.map(p => {
      const ref = this.bindLocal(p.name)
      return typeof ref === 'object' ? -(ref.slot + 1) : ref
    })
    if (expression && node.id) {
      const selfRef = this.bindLocal(node.id.name)
      proto.self = typeof selfRef === 'object' ? -(selfRef.slot + 2) : selfRef
    }
    if (body.type === 'BlockStatement') {
      this.hoistVars(body.body, true)
      this.hoistBlock(body.body, true)
      for (const statement of body.body) this.stmt(statement)
      this.emit(OP.PUSH_UNDEF, OP.RETURN)
    } else {
      this.expr(body)
      this.emit(OP.RETURN)
    }
    this.popScope()
    this.ctx = parent
    return index
  }

  // -- control flow helpers ------------------------------------------------

  labelTarget(label, kind) {
    const list = this.ctx.labels
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i]
      if (kind === 'continue' ? entry.continueTarget !== undefined : entry.breakTarget !== undefined) return entry
    }
    return null
  }

  cleanup(target) {
    for (let i = this.ctx.handlers; i > target.handlers; i--) this.emit(OP.POP_HANDLER)
    const depth = this.ctx.depth - target.depth
    if (depth > 0) this.emit(OP.EXIT_ENVS, depth)
  }

  // A label records how many `finally` regions were open when the construct was
  // created, so a break/continue knows which finalizers it must run first.
  makeLabel(values = {}) {
    return {
      breakTarget: null,
      continueTarget: null,
      depth: this.ctx.depth,
      handlers: this.ctx.handlers,
      finallyDepth: this.ctx.finallys.length,
      breakPatches: [],
      continuePatches: [],
      ...values
    }
  }

  // Runs a finalizer at the exit point of a jump or return. The value or jump
  // target stays on the stack below the finalizer code, which is stack balanced.
  runFinalizer(scope) {
    while (this.ctx.handlers > scope.handlersBefore) {
      this.emit(OP.POP_HANDLER)
      this.ctx.handlers--
    }
    const unwind = this.ctx.depth - scope.depth
    if (unwind > 0) {
      this.emit(OP.EXIT_ENVS, unwind)
      this.ctx.depth = scope.depth
    }
    const labels = this.ctx.labels
    this.ctx.labels = scope.labels
    if (scope.finalizer.type === 'BlockStatement') this.compileBlock(scope.finalizer.body, false)
    else this.stmt(scope.finalizer)
    this.ctx.labels = labels
    this.ctx.depth = scope.depth
    this.ctx.handlers = scope.handlersBefore
  }

  // Emits every finalizer that a `return` has to pass through, innermost first.
  emitReturnFinalizers() {
    const depth = this.ctx.depth
    const handlers = this.ctx.handlers
    const scopes = this.ctx.finallys
    for (let i = scopes.length - 1; i >= 0; i--) {
      const outer = scopes.slice(0, i)
      const saved = this.ctx.finallys
      this.ctx.finallys = outer
      this.runFinalizer(scopes[i])
      this.ctx.finallys = saved
    }
    this.ctx.depth = depth
    this.ctx.handlers = handlers
  }

  emitJumpTo(label, kind, op = OP.JUMP) {
    const depth = this.ctx.depth
    const handlers = this.ctx.handlers
    const target = kind === 'continue' ? label.continueTarget : label.breakTarget
    const exiting = this.ctx.finallys.slice(label.finallyDepth)
    if (exiting.length) {
      const saved = this.ctx.finallys
      for (let i = exiting.length - 1; i >= 0; i--) {
        this.ctx.finallys = saved.slice(0, label.finallyDepth + i)
        this.runFinalizer(exiting[i])
      }
      this.ctx.finallys = saved
    }
    this.cleanup(label)
    const slot = this.jump(op)
    if (target === null) {
      const patches = kind === 'continue' ? label.continuePatches : label.breakPatches
      patches.push(slot)
    } else {
      this.patch(slot, target)
    }
    this.ctx.depth = depth
    this.ctx.handlers = handlers
  }

  resolve(label) {
    if (label.breakTarget === null) label.breakTarget = this.mark()
    for (const at of label.breakPatches) this.patch(at, label.breakTarget)
    label.breakPatches.length = 0
    if (label.continueTarget === null) label.continueTarget = this.mark()
    for (const at of label.continuePatches) this.patch(at, label.continueTarget)
    label.continuePatches.length = 0
  }

  // -- statements ----------------------------------------------------------

  stmt(node) {
    switch (node.type) {
      case 'ExpressionStatement': {
        if (node.directive) return
        const exp = node.expression
        if (exp.type === 'AssignmentExpression' && exp.operator === '=') {
          if (exp.left.type === 'Identifier') {
            this.expr(exp.right)
            this.emitVarOp(OP.STORE_SLOT, OP.STORE_FAST, this.varRef(exp.left.name))
            return
          }
          if (exp.left.type === 'MemberExpression' && !exp.left.computed) {
            this.expr(exp.left.object)
            this.expr(exp.right)
            this.emit(OP.SET_PROP_FAST, this.str(exp.left.property.name))
            return
          }
        }
        this.expr(exp)
        this.emit(OP.POP)
        return
      }
      case 'BlockStatement':
        this.compileBlock(node.body, false)
        return
      case 'EmptyStatement':
      case 'FunctionDeclaration':
        return
      case 'VariableDeclaration':
        this.varDecl(node)
        return
      case 'IfStatement':
        this.expr(node.test)
        {
          const otherwise = this.jump(OP.JUMP_IF_FALSE)
          this.stmt(node.consequent)
          if (node.alternate) {
            const end = this.jump(OP.JUMP)
            this.patch(otherwise, this.mark())
            this.stmt(node.alternate)
            this.patch(end, this.mark())
          } else {
            this.patch(otherwise, this.mark())
          }
        }
        return
      case 'WhileStatement': {
        const test = this.mark()
        this.expr(node.test)
        const exit = this.jump(OP.JUMP_IF_FALSE)
        const label = this.makeLabel({ continueTarget: test })
        this.ctx.labels.push(label)
        this.stmt(node.body)
        this.ctx.labels.pop()
        this.emit(OP.JUMP, test)
        this.patch(exit, this.mark())
        label.breakTarget = this.mark()
        for (const at of label.breakPatches) this.patch(at, label.breakTarget)
        return
      }
      case 'DoWhileStatement': {
        const body = this.mark()
        const label = this.makeLabel()
        this.ctx.labels.push(label)
        this.stmt(node.body)
        this.ctx.labels.pop()
        label.continueTarget = this.mark()
        for (const at of label.continuePatches) this.patch(at, label.continueTarget)
        this.expr(node.test)
        this.emit(OP.JUMP_IF_TRUE, body)
        label.breakTarget = this.mark()
        for (const at of label.breakPatches) this.patch(at, label.breakTarget)
        return
      }
      case 'ForStatement':
        this.forStatement(node)
        return
      case 'SwitchStatement':
        this.switchStatement(node)
        return
      case 'BreakStatement': {
        const label = this.labelTarget(node, 'break')
        if (!label) unsupported(node, 'break outside a loop or switch')
        this.emitJumpTo(label, 'break')
        return
      }
      case 'ContinueStatement': {
        const label = this.labelTarget(node, 'continue')
        if (!label) unsupported(node, 'continue outside a loop')
        this.emitJumpTo(label, 'continue')
        return
      }
      case 'ThrowStatement':
        this.expr(node.argument)
        this.emit(OP.THROW)
        return
      case 'ReturnStatement':
        if (this.ctx.finallys.length === 0 && this.ctx.depth === 0 && node.argument?.type === 'Identifier') {
          const ref = this.varRef(node.argument.name)
          if (typeof ref === 'object') this.emit(OP.LOAD_SLOT, ref.slot, OP.RETURN)
          else this.emit(OP.LOAD_FAST_RETURN, ref)
          return
        }
        if (node.argument) this.expr(node.argument)
        else this.emit(OP.PUSH_UNDEF)
        if (this.ctx.finallys.length) this.emitReturnFinalizers()
        this.emit(OP.RETURN)
        return
      case 'TryStatement':
        this.tryStatement(node)
        return
      case 'DebuggerStatement':
        this.emit(OP.NOP)
        return
      default:
        unsupported(node, `${node.type} is not supported in this version`)
    }
  }

  varDecl(node) {
    for (const declarator of node.declarations) {
      if (node.kind === 'var') {
        if (declarator.init) {
          this.expr(declarator.init)
          this.emitVarOp(OP.INIT_SLOT, OP.INIT, this.varRef(declarator.id.name))
        }
      } else {
        if (declarator.init) this.expr(declarator.init)
        else this.emit(OP.PUSH_UNDEF)
        this.emitVarOp(OP.INIT_SLOT, OP.INIT, this.varRef(declarator.id.name))
      }
    }
  }

  forStatement(node) {
    const lexical = node.init?.type === 'VariableDeclaration' && node.init.kind !== 'var'
    if (!lexical) {
      if (node.init) {
        if (node.init.type === 'VariableDeclaration') this.varDecl(node.init)
        else { this.expr(node.init); this.emit(OP.POP) }
      }
      const test = this.mark()
      if (node.test) this.expr(node.test)
      else this.emit(OP.PUSH_TRUE)
      const exit = this.jump(OP.JUMP_IF_FALSE)
      const label = this.makeLabel()
      this.ctx.labels.push(label)
      this.stmt(node.body)
      this.ctx.labels.pop()
      label.continueTarget = this.mark()
      for (const at of label.continuePatches) this.patch(at, label.continueTarget)
      if (node.update) { this.expr(node.update); this.emit(OP.POP) }
      this.emit(OP.JUMP, test)
      label.breakTarget = this.mark()
      for (const at of label.breakPatches) this.patch(at, label.breakTarget)
      this.patch(exit, label.breakTarget)
      return
    }

    // Lexical for-init: one fresh environment per iteration so closures capture
    // each iteration's bindings, matching the language semantics.
    this.emit(OP.PUSH_ENV)
    this.ctx.depth++
    this.pushScope()
    const names = []
    for (const d of node.init.declarations) {
      const ref = this.bindLocal(d.id.name)
      if (typeof ref !== 'object') names.push(d.id.name)
      this.emitVarOp(OP.DECLARE_SLOT, OP.DECLARE, ref, node.init.kind === 'const' ? 2 : 1)
    }
    this.varDecl(node.init)
    const test = this.mark()
    if (node.test) this.expr(node.test)
    else this.emit(OP.PUSH_TRUE)
    const exit = this.jump(OP.JUMP_IF_FALSE)
    this.emit(OP.PUSH_ENV)
    this.ctx.depth++
    for (const name of names) this.emit(OP.CLONE, this.varRef(name))
    const label = this.makeLabel()
    this.ctx.labels.push(label)
    this.stmt(node.body)
    this.ctx.labels.pop()
    label.continueTarget = this.mark()
    for (const at of label.continuePatches) this.patch(at, label.continueTarget)
    for (const name of names) this.emit(OP.COPY_BACK, this.varRef(name))
    this.emit(OP.POP_ENV)
    this.ctx.depth--
    if (node.update) { this.expr(node.update); this.emit(OP.POP) }
    this.emit(OP.JUMP, test)
    label.breakTarget = this.mark()
    for (const at of label.breakPatches) this.patch(at, label.breakTarget)
    this.patch(exit, label.breakTarget)
    this.popScope()
    this.emit(OP.POP_ENV)
    this.ctx.depth--
  }

  switchStatement(node) {
    const hidden = this.sym()
    this.emit(OP.PUSH_ENV)
    this.ctx.depth++
    this.emit(OP.DECLARE, hidden, 1)
    this.expr(node.discriminant)
    this.emit(OP.INIT, hidden)
    this.emit(OP.POP)
    const label = this.makeLabel({ continueTarget: undefined })
    this.ctx.labels.push(label)
    const jumps = []
    let defaultIndex = -1
    node.cases.forEach((c, i) => {
      if (!c.test) { defaultIndex = i; return }
      this.emit(OP.LOAD, hidden)
      this.expr(c.test)
      this.emit(OP.BIN, this.binOp('==='))
      jumps.push({ at: this.jump(OP.JUMP_IF_TRUE), index: i })
    })
    // The fallback jump must come after every case test so a default in the
    // middle of the list still allows later cases to match first.
    const exit = defaultIndex >= 0 ? this.jump(OP.JUMP) : this.jump(OP.JUMP)
    const starts = []
    for (const c of node.cases) {
      starts.push(this.mark())
      for (const statement of c.consequent) this.stmt(statement)
    }
    const end = this.mark()
    for (const slot of jumps) this.patch(slot.at, starts[slot.index])
    if (defaultIndex >= 0) this.patch(exit, starts[defaultIndex])
    else this.patch(exit, end)
    label.breakTarget = end
    for (const at of label.breakPatches) this.patch(at, label.breakTarget)
    this.ctx.labels.pop()
    this.emit(OP.POP_ENV)
    this.ctx.depth--
  }

  tryStatement(node) {
    const handler = node.handler
    const finalizer = node.finalizer
    if (!handler && !finalizer) unsupported(node, 'try must have a catch or finally block')

    // The finalizer is compiled inline at every exit point (normal completion,
    // catch completion, rethrow, return, break, continue) so abrupt completions
    // run it exactly once. `scope` records where the finalizer must run.
    const scope = finalizer
      ? {
          finalizer,
          depth: this.ctx.depth,
          handlersBefore: this.ctx.handlers,
          labels: [...this.ctx.labels]
        }
      : null
    if (scope) this.ctx.finallys.push(scope)

    const handlerSlot = this.jump(OP.PUSH_HANDLER)
    this.ctx.handlers++
    this.stmt(node.block)
    this.emit(OP.POP_HANDLER)
    this.ctx.handlers--
    const toNormal = [this.jump(OP.JUMP)]

    // Exception entry: runtime restored the environment and popped the handler.
    const catchStart = this.mark()
    this.patch(handlerSlot, catchStart)

    if (handler) {
      this.emit(OP.PUSH_ENV)
      this.ctx.depth++
      this.pushScope()
      if (handler.param) {
        const ref = this.bindLocal(handler.param.name)
        if (typeof ref === 'object') {
          this.emit(OP.DECLARE_SLOT, ref.slot, 0, OP.INIT_SLOT, ref.slot)
        } else {
          this.emit(OP.BIND, ref)
        }
      }
      else this.emit(OP.POP)
      let rethrowSlot = -1
      if (scope) {
        rethrowSlot = this.jump(OP.PUSH_HANDLER)
        this.ctx.handlers++
      }
      this.stmt(handler.body)
      if (scope) {
        this.emit(OP.POP_HANDLER)
        this.ctx.handlers--
      }
      this.popScope()
      this.emit(OP.POP_ENV)
      this.ctx.depth--
      toNormal.push(this.jump(OP.JUMP))

      if (scope) {
        const rethrowStart = this.mark()
        this.patch(rethrowSlot, rethrowStart)
        this.emit(OP.POP_ENV)
        this.ctx.finallys.pop()
        this.runFinalizer(scope)
        this.ctx.finallys.push(scope)
        this.emit(OP.THROW)
      }
    } else if (scope) {
      this.ctx.finallys.pop()
      this.runFinalizer(scope)
      this.ctx.finallys.push(scope)
      this.emit(OP.THROW)
    }

    const normalStart = this.mark()
    for (const slot of toNormal) this.patch(slot, normalStart)

    if (scope) {
      this.ctx.finallys.pop()
      this.runFinalizer(scope)
    }
  }

  // -- expressions ---------------------------------------------------------

  expr(node) {
    switch (node.type) {
      case 'Literal': {
        if (node.regex) { this.emit(OP.PUSH_CONST, this.regex(node.regex.pattern, node.regex.flags)); return }
        const value = node.value
        if (value === null) { this.emit(OP.PUSH_NULL); return }
        if (value === true) { this.emit(OP.PUSH_TRUE); return }
        if (value === false) { this.emit(OP.PUSH_FALSE); return }
        if (typeof value === 'number') {
          if (Object.is(value, 0)) { this.emit(OP.PUSH_0); return }
          if (Object.is(value, 1)) { this.emit(OP.PUSH_1); return }
          this.emit(OP.PUSH_CONST, this.num(value))
          return
        }
        if (typeof value === 'string') { this.emit(OP.PUSH_CONST, this.str(value)); return }
        unsupported(node, 'this literal is not supported in this version')
        return
      }
      case 'Identifier':
        this.emitVarOp(OP.LOAD_SLOT, OP.LOAD, this.varRef(node.name))
        return
      case 'ThisExpression':
        this.emit(OP.PUSH_THIS)
        return
      case 'TemplateLiteral': {
        const quasis = node.quasis
        const expressions = node.expressions
        this.emit(OP.PUSH_CONST, this.str(quasis[0].value.cooked ?? quasis[0].value.raw))
        for (let i = 0; i < expressions.length; i++) {
          this.expr(expressions[i])
          this.emit(OP.BIN, this.binOp('+'))
          this.emit(OP.PUSH_CONST, this.str(quasis[i + 1].value.cooked ?? quasis[i + 1].value.raw))
          this.emit(OP.BIN, this.binOp('+'))
        }
        return
      }
      case 'ArrayExpression': {
        for (const element of node.elements) this.expr(element)
        this.emit(OP.MAKE_ARRAY, node.elements.length)
        return
      }
      case 'ObjectExpression': {
        for (const property of node.properties) {
          if (property.computed) this.expr(property.key)
          else {
            const key = property.key.type === 'Identifier' ? property.key.name : String(property.key.value)
            this.emit(OP.PUSH_CONST, this.str(key))
          }
          this.expr(property.value)
        }
        this.emit(OP.MAKE_OBJECT, node.properties.length)
        return
      }
      case 'MemberExpression': {
        if (!node.computed && node.object.type === 'Identifier') {
          const ref = this.varRef(node.object.name)
          if (typeof ref === 'object') this.emit(OP.LOAD_SLOT, ref.slot, OP.GET_PROP, this.str(node.property.name))
          else this.emit(OP.LOAD_GET_PROP, ref, this.str(node.property.name))
          return
        }
        this.expr(node.object)
        if (node.computed) { this.expr(node.property); this.emit(OP.GET_INDEX) }
        else this.emit(OP.GET_PROP, this.str(node.property.name))
        return
      }
      case 'CallExpression': {
        const callee = node.callee
        if (callee.type === 'MemberExpression') {
          if (!callee.computed && callee.object.type === 'Identifier' && node.arguments.every(a => a.type === 'Literal')) {
            const ref = this.varRef(callee.object.name)
            if (typeof ref === 'object') {
              this.emit(OP.LOAD_SLOT, ref.slot)
              for (const arg of node.arguments) this.expr(arg)
              this.emit(OP.CALL_METHOD, this.str(callee.property.name), node.arguments.length)
            } else {
              for (const arg of node.arguments) this.expr(arg)
              this.emit(OP.LOAD_CALL_METHOD, ref, this.str(callee.property.name), node.arguments.length)
            }
            return
          }
          this.expr(callee.object)
          if (callee.computed) {
            this.expr(callee.property)
            for (const arg of node.arguments) this.expr(arg)
            this.emit(OP.CALL_INDEX, node.arguments.length)
          } else {
            for (const arg of node.arguments) this.expr(arg)
            this.emit(OP.CALL_METHOD, this.str(callee.property.name), node.arguments.length)
          }
        } else if (callee.type === 'Identifier') {
          const ref = this.varRef(callee.name)
          if (typeof ref === 'object') {
            this.emit(OP.LOAD_SLOT, ref.slot)
            for (const arg of node.arguments) this.expr(arg)
            this.emit(OP.CALL, node.arguments.length)
          } else {
            for (const arg of node.arguments) this.expr(arg)
            this.emit(OP.LOAD_CALL, ref, node.arguments.length)
          }
        } else {
          this.expr(callee)
          for (const arg of node.arguments) this.expr(arg)
          this.emit(OP.CALL, node.arguments.length)
        }
        return
      }
      case 'NewExpression': {
        this.expr(node.callee)
        for (const arg of node.arguments) this.expr(arg)
        this.emit(OP.NEW, node.arguments.length)
        return
      }
      case 'UnaryExpression':
        this.unary(node)
        return
      case 'UpdateExpression':
        this.update(node)
        return
      case 'BinaryExpression': {
        const op = node.operator
        if ((op === '&' || op === '|') && Math.random() < 0.5) {
          this.expr(node.left)
          this.emit(OP.UN, this.unOp('~'))
          this.expr(node.right)
          this.emit(OP.UN, this.unOp('~'))
          this.emit(OP.BIN, this.binOp(op === '&' ? '|' : '&'))
          this.emit(OP.UN, this.unOp('~'))
          return
        }
        if (op === '^'
          && node.left.type === 'Literal' && (typeof node.left.value === 'number' || typeof node.left.value === 'boolean')
          && node.right.type === 'Literal' && (typeof node.right.value === 'number' || typeof node.right.value === 'boolean')
          && Math.random() < 0.65) {
          // Safe MBA expansion for a ^ b -> ((a | b) - (a & b)) | 0
          this.expr(node.left)
          this.expr(node.right)
          this.emit(OP.BIN, this.binOp('|'))
          this.expr(node.left)
          this.expr(node.right)
          this.emit(OP.BIN, this.binOp('&'))
          this.emit(OP.BIN, this.binOp('-'))
          this.emit(OP.PUSH_0)
          this.emit(OP.BIN, this.binOp('|'))
          return
        }
        this.expr(node.left)
        this.expr(node.right)
        this.emit(OP.BIN, this.binOp(op))
        return
      }
      case 'LogicalExpression': {
        this.expr(node.left)
        this.emit(OP.DUP)
        const op = node.operator === '&&' ? OP.JUMP_IF_FALSE : node.operator === '||' ? OP.JUMP_IF_TRUE : OP.JUMP_IF_NOT_NULLISH
        const end = this.jump(op)
        this.emit(OP.POP)
        this.expr(node.right)
        this.patch(end, this.mark())
        return
      }
      case 'ConditionalExpression': {
        this.expr(node.test)
        const otherwise = this.jump(OP.JUMP_IF_FALSE)
        this.expr(node.consequent)
        const end = this.jump(OP.JUMP)
        this.patch(otherwise, this.mark())
        this.expr(node.alternate)
        this.patch(end, this.mark())
        return
      }
      case 'AssignmentExpression':
        this.assignment(node)
        return
      case 'SequenceExpression': {
        node.expressions.forEach((expression, i) => {
          this.expr(expression)
          if (i < node.expressions.length - 1) this.emit(OP.POP)
        })
        return
      }
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const index = this.compileFunction(node, true)
        this.emit(OP.MAKE_FUNC, index)
        return
      }
      default:
        unsupported(node, `${node.type} is not supported in this version`)
    }
  }

  unary(node) {
    const argument = node.argument
    if (node.operator === 'delete') {
      if (argument.type === 'MemberExpression') {
        this.expr(argument.object)
        if (argument.computed) { this.expr(argument.property); this.emit(OP.DELETE_INDEX) }
        else this.emit(OP.DELETE_PROP, this.str(argument.property.name))
      } else {
        this.expr(argument)
        this.emit(OP.POP, OP.PUSH_TRUE)
      }
      return
    }
    if (node.operator === 'void') {
      this.expr(argument)
      this.emit(OP.POP, OP.PUSH_UNDEF)
      return
    }
    if (node.operator === 'typeof' && argument.type === 'Identifier') {
      const ref = this.varRef(argument.name)
      if (typeof ref === 'object') this.emit(OP.LOAD_SLOT, ref.slot, OP.UN, this.unMap ? this.unMap[4] : 4)
      else this.emit(OP.TYPEOF_NAME, ref)
      return
    }
    this.expr(argument)
    this.emit(OP.UN, this.unOp(node.operator))
  }

  update(node) {
    const delta = (node.operator === '++' ? 1 : -1) & 0xff
    const prefix = node.prefix ? 1 : 0
    const argument = node.argument
    if (argument.type === 'Identifier') {
      this.emitVarOp(OP.UPDATE_SLOT, OP.UPDATE_NAME, this.varRef(argument.name), delta, prefix)
      return
    }
    if (argument.type !== 'MemberExpression') unsupported(node, 'invalid update target')
    this.expr(argument.object)
    if (argument.computed) { this.expr(argument.property); this.emit(OP.UPDATE_INDEX, delta, prefix) }
    else this.emit(OP.UPDATE_PROP, this.str(argument.property.name), delta, prefix)
  }

  assignment(node) {
    const left = node.left
    const operator = node.operator
    const simple = operator === '='
    const bin = simple ? -1 : this.binOp(operator.slice(0, -1))
    if (left.type === 'Identifier') {
      const name = this.varRef(left.name)
      if (simple) { this.expr(node.right); this.emitVarOp(OP.STORE_SLOT, OP.STORE, name); return }
      if (typeof name === 'object') {
        this.emit(OP.LOAD_SLOT, name.slot)
        this.expr(node.right)
        this.emit(OP.BIN, bin, OP.STORE_SLOT, name.slot)
        return
      }
      this.expr(node.right)
      this.emit(OP.LOAD_BIN_STORE, name, bin)
      return
    }
    if (left.type !== 'MemberExpression') unsupported(node, 'invalid assignment target')
    if (left.computed) {
      this.expr(left.object)
      this.expr(left.property)
      if (simple) {
        this.expr(node.right)
        this.emit(OP.SET_INDEX)
      } else {
        this.emit(OP.DUP2, OP.GET_INDEX)
        this.expr(node.right)
        this.emit(OP.BIN, bin, OP.SET_INDEX)
      }
      return
    }
    const name = this.str(left.property.name)
    this.expr(left.object)
    if (simple) {
      this.expr(node.right)
      this.emit(OP.SET_PROP, name)
    } else {
      this.emit(OP.DUP, OP.GET_PROP, name)
      this.expr(node.right)
      this.emit(OP.BIN, bin, OP.SET_PROP, name)
    }
  }
}
