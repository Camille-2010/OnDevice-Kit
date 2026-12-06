import {Parser} from 'expr-eval';

import {TalentEngine, TalentResult, ToolDefinition} from './types';

export class CalculateEngine implements TalentEngine {
  readonly name = 'calculate';
  // allowMemberAccess: false blocks the `(0).constructor.constructor("…")()`
  // sandbox-escape on RN runtimes where Hermes is disabled and a JIT lives
  // behind the Function constructor. Math operators and the standard
  // library still resolve through expr-eval's evaluator without member
  // access, so this only removes a privilege the model never legitimately
  // needs.
  private parser = new Parser({allowMemberAccess: false});

  async execute(args: Record<string, any>): Promise<TalentResult> {
    const expression =
      typeof args.expression === 'string' ? args.expression : '';
    if (!expression) {
      return {
        type: 'error',
        summary: 'calculate: missing or empty "expression" argument',
        errorMessage:
          'expression argument is required and must be a non-empty string',
      };
    }
    // 2026-11-11 审计:evaluate 是同步求值,跑在 JS 线程上——模型给出
    // 超长/深嵌套表达式会长时间阻塞 JS 线程(App 级 DoS,LLM10)。
    // 300 字符足够任何合理算式;深层括号的解析递归也随之受限。
    if (expression.length > 300) {
      return {
        type: 'error',
        summary: 'calculate: expression too long (max 300 chars)',
        errorMessage: 'expression too long (max 300 chars)',
      };
    }

    try {
      const result = this.parser.evaluate(expression);
      // toPrecision 的入参必须在 1..100 之间，否则直接 RangeError。
      // precision 来自模型输出，必须夹紧——否则一个瞎填的值就会把
      // 一次正常的计算变成报错。
      const rawPrecision =
        typeof args.precision === 'number' && Number.isFinite(args.precision)
          ? args.precision
          : 10;
      const precision = Math.min(21, Math.max(1, Math.trunc(rawPrecision)));
      const formatted =
        typeof result === 'number'
          ? parseFloat(result.toPrecision(precision)).toString()
          : String(result);
      return {
        type: 'text',
        summary: `${expression} = ${formatted}`,
      };
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      return {
        type: 'error',
        summary: `calculate: failed to evaluate "${expression}"`,
        errorMessage: errMsg,
      };
    }
  }

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: 'calculate',
        description:
          'Evaluate a mathematical expression and return the result.',
        parameters: {
          type: 'object',
          properties: {
            expression: {
              type: 'string',
              description:
                'Mathematical expression to evaluate (e.g., "2^10", "sqrt(144)", "sin(pi/2)").',
            },
            precision: {
              type: 'number',
              description: 'Number of significant digits (default: 10).',
            },
          },
          required: ['expression'],
        },
      },
    };
  }
}
