import {compressTree, parseGuiOwlOperation, parseTreeAction} from '../agent';

/** 构造 dumpNodes 风格的原始 JSON。 */
function tree(nodes: object[]): string {
  return JSON.stringify({nodes});
}

describe('compressTree', () => {
  it('压缩出带编号的元素清单，按先 y 后 x 排序', () => {
    const raw = tree([
      {
        cls: 'android.widget.Button',
        text: '确定',
        bounds: '[100,200][200,260]',
        clickable: true,
      },
      {
        cls: 'android.widget.EditText',
        text: '',
        bounds: '[50,100][400,150]',
        clickable: true,
        editable: true,
      },
      {
        cls: 'android.widget.TextView',
        text: '仅说明文字',
        bounds: '[0,0][500,50]',
        clickable: false,
      },
    ]);
    const {elements, observation} = compressTree(raw);
    // 编号规则：交互元素排前（各自按 y→x 阅读序），纯说明节点垫底占高位编号
    expect(elements.length).toBe(3);
    expect(elements[0].editable).toBe(true);
    expect(elements[1].label).toContain('确定');
    expect(elements[2].label).toContain('仅说明文字');
    expect(observation).toMatch(/\[1\]/);
    expect(observation).toMatch(/\[3\]/);
  });

  it('零尺寸节点被剔除', () => {
    const raw = tree([
      {cls: 'Button', text: '坏', bounds: '[10,10][10,10]', clickable: true},
    ]);
    const {elements, observation} = compressTree(raw);
    expect(elements).toHaveLength(0);
    expect(observation).toBe('');
  });

  it('非法 JSON 返回空而不抛异常', () => {
    const {elements, observation} = compressTree('not json at all');
    expect(elements).toHaveLength(0);
    expect(observation).toBe('');
  });

  it('坐标取 bounds 中心', () => {
    const raw = tree([
      {cls: 'Button', text: 'A', bounds: '[0,0][100,100]', clickable: true},
    ]);
    const {elements} = compressTree(raw);
    expect(elements[0].x).toBe(50);
    expect(elements[0].y).toBe(50);
  });

  it('交互元素封顶 50（全部可交互时不补说明位）', () => {
    const nodes: object[] = [];
    for (let i = 0; i < 80; i++) {
      nodes.push({
        cls: 'Button',
        text: `按钮${i}`,
        bounds: `[0,${i * 100}][100,${i * 100 + 80}]`,
        clickable: true,
      });
    }
    const {elements} = compressTree(tree(nodes));
    expect(elements.length).toBe(50);
  });
});

describe('parseTreeAction', () => {
  it('直接解析纯净 JSON', () => {
    expect(parseTreeAction('{"action":"tap","element":3}')).toEqual({
      action: 'tap',
      element: 3,
    });
  });

  it('解析 ```json 代码块包裹的输出', () => {
    const out = '好的，我来点击：\n```json\n{"action":"tap","element":5}\n```';
    expect(parseTreeAction(out)?.element).toBe(5);
  });

  it('从前后混有说明文字的输出中抠出 JSON', () => {
    const out =
      '我觉得应该点击第 2 个输入框 {"action":"text","element":2,"content":"你好"} 然后完成';
    const act = parseTreeAction(out);
    expect(act?.action).toBe('text');
    expect(act?.content).toBe('你好');
  });

  it('容忍单引号和尾逗号', () => {
    const out = "{'action':'finish','result':'done',}";
    expect(parseTreeAction(out)?.action).toBe('finish');
  });

  it('无 JSON 时返回 null', () => {
    expect(parseTreeAction('我 refuse to comply')).toBeNull();
    expect(parseTreeAction('')).toBeNull();
  });

  it('解析 scroll 翻页动作', () => {
    const act = parseTreeAction('{"action":"scroll","content":"down"}');
    expect(act?.action).toBe('scroll');
    expect(act?.content).toBe('down');
  });
});

describe('parseGuiOwlOperation', () => {
  it('解析 Click 像素坐标', () => {
    const a = parseGuiOwlOperation('Click (144, 248, 144, 248)', '点它');
    expect(a?.action).toBe('click');
    expect(a?.x).toBe(144);
    expect(a?.y).toBe(248);
    expect(a?.explanation).toBe('点它');
  });

  it('解析 Swipe 四参数', () => {
    const a = parseGuiOwlOperation('Swipe (512, 708, 512, 353)', '');
    expect(a?.action).toBe('swipe');
    expect(a?.x2).toBe(512);
    expect(a?.y2).toBe(353);
  });

  it('解析 Type 输入文字', () => {
    const a = parseGuiOwlOperation('Type ("你好世界")', '');
    expect(a?.action).toBe('type');
    expect(a?.text).toBe('你好世界');
  });

  it('解析 Press Home / Press Back', () => {
    expect(parseGuiOwlOperation('Press (Home)', '')?.action).toBe('home');
    expect(parseGuiOwlOperation('Press (Back)', '')?.action).toBe('back');
  });

  it('解析 Open 应用名', () => {
    const a = parseGuiOwlOperation('Open ("设置")', '');
    expect(a?.action).toBe('open');
    expect(a?.text).toBe('设置');
  });

  it('识别任务完成', () => {
    expect(parseGuiOwlOperation('Done', '搞定了')?.action).toBe('done');
    expect(parseGuiOwlOperation('Finished ("all set")', '')?.action).toBe(
      'done',
    );
  });

  it('未知动作标 unknown 而不是崩溃', () => {
    expect(parseGuiOwlOperation('Teleport (3, 4)', '')?.action).toBe('unknown');
    expect(parseGuiOwlOperation('', '')).toBeNull();
  });
});
