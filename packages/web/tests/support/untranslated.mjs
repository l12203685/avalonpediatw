/** 找出程式裡沒有走翻譯的中文（translated-text.test.mjs 用）。規則的說明在 src/i18n/tx.ts。 */
import ts from 'typescript';

const HAN = /\p{Script=Han}/u;
const SKIP = /不翻：/;
const COMPARE = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword,
]);
/** 這些方法的參數是拿來比對，不是給人看的。 */
const MATCHERS = new Set(['includes', 'startsWith', 'endsWith', 'indexOf', 'lastIndexOf', 'split', 'has', 'get', 'test', 'match', 'localeCompare']);

const isFunction = (n) => ts.isFunctionLike(n) && !ts.isTypeNode(n) && 'body' in n && n.body;
const nameOf = (e) => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '');
const enclosing = (n) => { let p = n.parent; while (p && !isFunction(p)) p = p.parent; return p ?? null; };

/** 字串或樣板 → 中文原句（變數寫成 {0}、{1}……）；不是字串就 null。 */
export function sentenceOf(n) {
  if (ts.isStringLiteralLike(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join('');
  return null;
}

/** 一個檔 → { problems: [{ line, message }], sentences: [{ text, line }] } */
export function scanSource(fileName, text) {
  const src = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const problems = [];
  const sentences = [];
  const line = (n) => src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1;
  const problem = (n, message) => problems.push({ line: line(n), message });
  const usesHook = /\buseTx\(\)/.test(text);

  const skipped = (n) => [...(ts.getLeadingCommentRanges(text, n.getFullStart()) ?? []), ...(ts.getTrailingCommentRanges(text, n.getFullStart()) ?? [])].some((r) => SKIP.test(text.slice(r.pos, r.end)))
    || (ts.isJsxExpression(n) && !n.expression && SKIP.test(n.getText(src)));

  /** tx 呼叫的時機：檔案最外層、載入時就會跑的地方，文字會停在那時的語言。 */
  function checkTiming(call) {
    const fn = enclosing(call);
    if (!fn) return problem(call, 'tx 在檔案最外層就算好了，換語言不會跟著換：改成 get 或函式');
    let at = fn.parent;
    while (ts.isParenthesizedExpression(at)) at = at.parent;
    if (!ts.isCallExpression(at)) return undefined;
    if (!enclosing(at)) return problem(call, 'tx 在檔案最外層就算好了（包在最外層呼叫的函式裡）：改成 get 或函式');
    if (nameOf(at.expression) === 'useMemo' && at.arguments[0] === fn) {
      const deps = at.arguments[1]?.getText(src) ?? '';
      if (!usesHook || !/\btx\b/.test(deps)) return problem(call, 'useMemo 裡的 tx：改用 const tx = useTx()，並把 tx 放進依賴');
    }
    return undefined;
  }

  function sentence(node, call) {
    const value = sentenceOf(node);
    if (value === null) return false;
    if (!HAN.test(value)) return true;
    if (/^\s|\s$/.test(value)) problem(node, `頭尾有空白：「${value}」`);
    sentences.push({ text: value, line: line(node) });
    checkTiming(call);
    return true;
  }

  function visit(n) {
    if (skipped(n)) return;
    if (ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isImportDeclaration(n) || ts.isRegularExpressionLiteral(n)) return;
    if (ts.isTaggedTemplateExpression(n) && /^(tx|txNode)$/.test(nameOf(n.tag))) {
      sentence(n.template, n);
      if (ts.isTemplateExpression(n.template)) n.template.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    if (ts.isCallExpression(n)) {
      const name = nameOf(n.expression);
      if (name === 'tx' && ts.isIdentifier(n.expression)) {
        // tx(條件 ? '甲' : '乙') 也可以；tx(變數) 的字要在別的地方登記，這裡看不出來，不收
        const arg = (a) => {
          while (ts.isParenthesizedExpression(a)) a = a.expression;
          if (ts.isConditionalExpression(a)) { visit(a.condition); arg(a.whenTrue); arg(a.whenFalse); return; }
          if (ts.isTemplateExpression(a)) problem(a, 'tx(`…${}…`) 要寫成 tx`…${}…`');
          else if (!sentence(a, n)) problem(a, 'tx 裡要直接寫中文；要顯示變數，就在寫那句中文的地方包 tx');
        };
        n.arguments.forEach(arg);
        return;
      }
      if (/^console\./.test(n.expression.getText(src))) return;
      if (ts.isPropertyAccessExpression(n.expression) && MATCHERS.has(name)) { visit(n.expression.expression); n.arguments.forEach((a) => { if (sentenceOf(a) === null) visit(a); }); return; }
    }
    if (ts.isBinaryExpression(n) && COMPARE.has(n.operatorToken.kind)) {
      for (const side of [n.left, n.right]) if (sentenceOf(side) === null) visit(side);
      return;
    }
    if (ts.isCaseClause(n)) { n.statements.forEach(visit); return; }
    if (ts.isElementAccessExpression(n)) { visit(n.expression); if (sentenceOf(n.argumentExpression) === null) visit(n.argumentExpression); return; }
    if (ts.isPropertyAssignment(n) || ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isPropertyDeclaration(n)) { ts.forEachChild(n, (c) => { if (c !== n.name) visit(c); }); return; }

    const value = ts.isJsxText(n) ? n.text.trim() : sentenceOf(n);
    if (value !== null && HAN.test(value)) problem(n, `沒翻譯：「${value.replace(/\s+/g, ' ').slice(0, 60)}」`);
    ts.forEachChild(n, visit);
  }
  visit(src);
  return { problems, sentences };
}
