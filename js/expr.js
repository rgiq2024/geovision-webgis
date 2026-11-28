// Safe expression language (no eval). Used by: field calculator, query builder,
// labels, and the raster calculator.
//
//   numbers 1.5  strings 'text'  fields: name or "field with spaces"
//   + - * / % ^   == != < <= > >=  (= and <> also work)   and or not
//   functions: abs sqrt round(x,n) floor ceil min max log ln exp pow
//              if(cond,a,b) upper lower concat len coalesce int float str

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new Error(`Invalid number at position ${i + 1}`);
      out.push({ t: 'num', v: parseFloat(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) { s += src[j]; j++; }
      if (j >= src.length) throw new Error(`Unterminated quote starting at position ${i + 1}`);
      out.push(c === "'" ? { t: 'str', v: s } : { t: 'id', v: s });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const w = /^[A-Za-z_$][A-Za-z0-9_$.]*/.exec(src.slice(i))[0];
      const lw = w.toLowerCase();
      if (lw === 'and' || lw === 'or' || lw === 'not') out.push({ t: 'op', v: lw });
      else if (lw === 'true' || lw === 'false') out.push({ t: 'num', v: lw === 'true' });
      else if (lw === 'null') out.push({ t: 'num', v: null });
      else out.push({ t: 'id', v: w });
      i += w.length;
      continue;
    }
    const two = src.substr(i, 2);
    const map2 = { '<=': '<=', '>=': '>=', '==': '==', '!=': '!=', '<>': '!=', '&&': 'and', '||': 'or' };
    if (map2[two]) { out.push({ t: 'op', v: map2[two] }); i += 2; continue; }
    if ('+-*/%^()<>=!,'.includes(c)) {
      out.push({ t: 'op', v: c === '=' ? '==' : c === '!' ? 'not' : c });
      i++;
      continue;
    }
    throw new Error(`Unexpected character '${c}' at position ${i + 1}`);
  }
  return out;
}

export function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v) => peek()?.t === 'op' && peek().v === v;
  const take = (v) => {
    if (!isOp(v)) throw new Error(`Expected '${v}'${peek() ? ` but found '${peek().v}'` : ' at end of expression'}`);
    p++;
  };
  const bin = (next, ops) => () => {
    let a = next();
    while (peek()?.t === 'op' && ops.includes(peek().v)) { const op = toks[p++].v; a = { k: 'bin', op, a, b: next() }; }
    return a;
  };
  let orE;
  const primary = () => {
    const t = toks[p++];
    if (!t) throw new Error('Unexpected end of expression');
    if (t.t === 'num' || t.t === 'str') return { k: 'lit', v: t.v };
    if (t.t === 'id') {
      if (isOp('(')) {
        p++;
        const args = [];
        if (!isOp(')')) { do { args.push(orE()); } while (isOp(',') && ++p); }
        take(')');
        return { k: 'call', n: t.v.toLowerCase(), args };
      }
      return { k: 'var', n: t.v };
    }
    if (t.v === '(') { const e = orE(); take(')'); return e; }
    throw new Error(`Unexpected '${t.v}'`);
  };
  const unary = () => {
    if (isOp('-')) { p++; return { k: 'neg', a: unary() }; }
    if (isOp('+')) { p++; return unary(); }
    const b = primary();
    if (isOp('^')) { p++; return { k: 'bin', op: '^', a: b, b: unary() }; }
    return b;
  };
  const mul = bin(unary, ['*', '/', '%']);
  const add = bin(mul, ['+', '-']);
  const cmp = bin(add, ['==', '!=', '<', '<=', '>', '>=']);
  const not = () => { if (isOp('not')) { p++; return { k: 'not', a: not() }; } return cmp(); };
  const andE = bin(not, ['and']);
  orE = bin(andE, ['or']);
  const ast = orE();
  if (p < toks.length) throw new Error(`Unexpected '${toks[p].v}' after end of expression`);
  return ast;
}

const truthy = (v) => !(v === 0 || v === false || v == null || v === '' || Number.isNaN(v));

const FNS = {
  abs: Math.abs, sqrt: Math.sqrt, floor: Math.floor, ceil: Math.ceil, exp: Math.exp,
  log: Math.log10, ln: Math.log, pow: Math.pow,
  min: (...a) => Math.min(...a), max: (...a) => Math.max(...a),
  round: (x, n = 0) => { const f = 10 ** n; return Math.round(x * f) / f; },
  upper: (s) => String(s ?? '').toUpperCase(), lower: (s) => String(s ?? '').toLowerCase(),
  concat: (...a) => a.map((x) => x ?? '').join(''), len: (s) => String(s ?? '').length,
  coalesce: (...a) => a.find((x) => x != null && x !== ''), int: (x) => Math.trunc(Number(x)),
  float: (x) => Number(x), str: (x) => String(x ?? ''),
};

/**
 * Compile an expression. resolveVar(name) must return a getter (env) => value,
 * or throw a helpful error if the name is unknown.
 */
export function compile(src, resolveVar, extraFns = {}) {
  const ast = parse(src);
  const vars = new Set();
  const c = (n) => {
    switch (n.k) {
      case 'lit': { const v = n.v; return () => v; }
      case 'var': vars.add(n.n); return resolveVar(n.n);
      case 'neg': { const a = c(n.a); return (e) => -a(e); }
      case 'not': { const a = c(n.a); return (e) => !truthy(a(e)); }
      case 'call': {
        if (n.n === 'if') {
          if (n.args.length !== 3) throw new Error('if() needs 3 arguments: if(condition, then, else)');
          const [q, a, b] = n.args.map(c);
          return (e) => (truthy(q(e)) ? a(e) : b(e));
        }
        const f = extraFns[n.n] || FNS[n.n];
        if (!f) throw new Error(`Unknown function '${n.n}()'`);
        const args = n.args.map(c);
        return (e) => f(...args.map((g) => g(e)));
      }
      case 'bin': {
        const a = c(n.a), b = c(n.b);
        switch (n.op) {
          case '+': return (e) => { const x = a(e), y = b(e); return typeof x === 'string' || typeof y === 'string' ? `${x ?? ''}${y ?? ''}` : x + y; };
          case '-': return (e) => a(e) - b(e);
          case '*': return (e) => a(e) * b(e);
          case '/': return (e) => { const y = b(e); return y === 0 ? NaN : a(e) / y; };
          case '%': return (e) => a(e) % b(e);
          case '^': return (e) => a(e) ** b(e);
          // eslint-disable-next-line eqeqeq
          case '==': return (e) => a(e) == b(e);
          // eslint-disable-next-line eqeqeq
          case '!=': return (e) => a(e) != b(e);
          case '<': return (e) => a(e) < b(e);
          case '<=': return (e) => a(e) <= b(e);
          case '>': return (e) => a(e) > b(e);
          case '>=': return (e) => a(e) >= b(e);
          case 'and': return (e) => truthy(a(e)) && truthy(b(e));
          case 'or': return (e) => truthy(a(e)) || truthy(b(e));
          default: throw new Error(`Unknown operator ${n.op}`);
        }
      }
      default: throw new Error('Invalid expression');
    }
  };
  const fn = c(ast);
  return { fn, vars: [...vars] };
}

/** Compile an expression evaluated against GeoJSON features. */
export function compileFeatureExpr(src, fields, extraFns = {}) {
  const lower = new Map(fields.map((f) => [f.toLowerCase(), f]));
  const special = {
    $area: (f) => (/Polygon/.test(f.geometry?.type) ? turf.area(f) : 0),
    $perimeter: (f) => (/Polygon/.test(f.geometry?.type) ? turf.length(turf.polygonToLine(f), { units: 'meters' }) : 0),
    $length: (f) => (/Line/.test(f.geometry?.type) ? turf.length(f, { units: 'meters' }) : 0),
    $x: (f) => turf.centroid(f).geometry.coordinates[0],
    $y: (f) => turf.centroid(f).geometry.coordinates[1],
    $id: (f) => f.properties?._fid,
  };
  return compile(src, (name) => {
    const key = name.toLowerCase();
    if (special[key]) return special[key];
    const real = fields.includes(name) ? name : lower.get(key);
    if (!real) throw new Error(`Field '${name}' does not exist. Available: ${fields.join(', ') || 'none'} (plus $area, $perimeter, $length, $x, $y)`);
    return (f) => f.properties?.[real];
  }, extraFns);
}

export { truthy };
