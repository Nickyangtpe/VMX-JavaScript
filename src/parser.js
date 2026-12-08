import { parse as acornParse } from 'acorn'

export class ObfuscationError extends Error {
  constructor(code, message, loc) {
    super(message)
    this.name = 'ObfuscationError'
    this.code = code
    this.line = loc?.line ?? null
    this.column = loc?.column ?? null
  }
}

const ALLOWED = new Set([
  'Program', 'ExpressionStatement', 'BlockStatement', 'EmptyStatement',
  'VariableDeclaration', 'VariableDeclarator', 'FunctionDeclaration',
  'FunctionExpression', 'ArrowFunctionExpression', 'ReturnStatement',
  'IfStatement', 'WhileStatement', 'DoWhileStatement', 'ForStatement',
  'BreakStatement', 'ContinueStatement', 'SwitchStatement', 'SwitchCase',
  'ThrowStatement', 'TryStatement', 'CatchClause', 'DebuggerStatement',
  'Literal', 'Identifier', 'ThisExpression', 'TemplateLiteral',
  'TemplateElement', 'ArrayExpression', 'ObjectExpression', 'Property',
  'MemberExpression', 'CallExpression', 'NewExpression', 'UnaryExpression',
  'UpdateExpression', 'BinaryExpression', 'LogicalExpression',
  'ConditionalExpression', 'AssignmentExpression', 'SequenceExpression'
])

const REJECTED = {
  ForInStatement: 'for-in is not supported in this version',
  ForOfStatement: 'for-of is not supported in this version',
  ClassDeclaration: 'class syntax is not supported in this version',
  ClassExpression: 'class syntax is not supported in this version',
  ImportDeclaration: 'ES modules are not supported in this version',
  ExportNamedDeclaration: 'ES modules are not supported in this version',
  ExportDefaultDeclaration: 'ES modules are not supported in this version',
  ExportAllDeclaration: 'ES modules are not supported in this version',
  ImportExpression: 'dynamic import is not supported in this version',
  AwaitExpression: 'async/await is not supported in this version',
  YieldExpression: 'generators are not supported in this version',
  SpreadElement: 'spread syntax is not supported in this version',
  RestElement: 'rest syntax is not supported in this version',
  ObjectPattern: 'destructuring is not supported in this version',
  ArrayPattern: 'destructuring is not supported in this version',
  AssignmentPattern: 'default parameters are not supported in this version',
  ChainExpression: 'optional chaining is not supported in this version',
  TaggedTemplateExpression: 'tagged templates are not supported in this version',
  MetaProperty: 'new.target / import.meta are not supported in this version',
  Super: 'super is not supported in this version',
  WithStatement: 'with is not supported in this version',
  LabeledStatement: 'labelled statements are not supported in this version'
}

function fail(code, message, node) {
  throw new ObfuscationError(code, message, node?.loc?.start)
}

export function parse(source) {
  if (typeof source !== 'string') fail('INVALID_INPUT', 'Source must be a string')
  let ast
  try {
    ast = acornParse(source, {
      ecmaVersion: 2021,
      sourceType: 'script',
      locations: true,
      allowHashBang: true
    })
  } catch (error) {
    const message = error.message.replace(/\s*\(\d+:\d+\)$/, '')
    if (/sourceType: module|'import' and 'export' may appear only with/i.test(message)) {
      throw new ObfuscationError('UNSUPPORTED_SYNTAX', 'ES modules are not supported in this version', error.loc)
    }
    throw new ObfuscationError('PARSE_ERROR', message, error.loc)
  }
  validate(ast)
  return ast
}

function validate(node) {
  if (!node || typeof node.type !== 'string') return
  if (REJECTED[node.type]) fail('UNSUPPORTED_SYNTAX', REJECTED[node.type], node)
  if (!ALLOWED.has(node.type)) fail('UNSUPPORTED_SYNTAX', `${node.type} is not supported in this version`, node)

  switch (node.type) {
    case 'Literal':
      if (node.bigint !== undefined) fail('UNSUPPORTED_SYNTAX', 'BigInt literals are not supported in this version', node)
      break
    case 'Identifier':
      if (node.name === 'eval') fail('UNSUPPORTED_SYNTAX', 'eval is not supported', node)
      break
    case 'VariableDeclarator':
      if (node.id.type !== 'Identifier') fail('UNSUPPORTED_SYNTAX', 'destructuring is not supported in this version', node.id)
      break
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      if (node.async) fail('UNSUPPORTED_SYNTAX', 'async functions are not supported in this version', node)
      if (node.generator) fail('UNSUPPORTED_SYNTAX', 'generators are not supported in this version', node)
      for (const param of node.params) {
        if (param.type !== 'Identifier') fail('UNSUPPORTED_SYNTAX', 'only simple identifier parameters are supported', param)
      }
      break
    case 'Property':
      if (node.kind !== 'init') fail('UNSUPPORTED_SYNTAX', 'getters and setters are not supported in this version', node)
      break
    case 'ArrayExpression':
      for (const element of node.elements) {
        if (element === null) fail('UNSUPPORTED_SYNTAX', 'array holes are not supported in this version', node)
      }
      break
    case 'NewExpression':
      if (node.callee.type === 'Identifier' && node.callee.name === 'Function') {
        fail('UNSUPPORTED_SYNTAX', 'the Function constructor is not supported', node.callee)
      }
      break
    case 'CallExpression':
      if (node.callee.type === 'Identifier' && node.callee.name === 'eval') {
        fail('UNSUPPORTED_SYNTAX', 'eval is not supported', node.callee)
      }
      break
    case 'AssignmentExpression':
      if (['&&=', '||=', '??='].includes(node.operator)) {
        fail('UNSUPPORTED_SYNTAX', 'logical assignment is not supported in this version', node)
      }
      break
  }

  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'range') continue
    const value = node[key]
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === 'string') validate(item)
    } else if (value && typeof value.type === 'string') {
      validate(value)
    }
  }
}

export function hasUseStrict(body) {
  if (!Array.isArray(body)) return false
  for (const statement of body) {
    if (statement.type !== 'ExpressionStatement' || typeof statement.directive !== 'string') break
    if (statement.directive === 'use strict') return true
  }
  return false
}
