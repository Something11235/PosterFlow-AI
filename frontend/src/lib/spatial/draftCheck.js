import {getLineInfo,parse} from 'acorn';
import {checkFreeProject,sourceLimit,sourceProject} from './free.js';

// Match previewPage's strict function and injected names. Parse locally as data,
// including the delimiters, so a draft cannot end the function and start another.
const prefix='window.startScene(function(THREE,scene,camera,renderer,controls,animate){\n"use strict";\n';
const suffix='\n});';

function issue(source,message,offset) {
  if(!Number.isInteger(offset))return {ok:false,message};
  const {line,column}=getLineInfo(source,Math.max(0,Math.min(source.length,offset)));
  return {ok:false,message,line,column:column+1};
}

function syntaxIssue(source,error) {
  if(!(error instanceof SyntaxError))return issue(source,'无法完成本地检查，请先备份草稿，再检查代码是否嵌套过深。');
  const offset=error.pos-prefix.length;
  let message='这里的代码无法解析，请检查附近的语句、引号和括号。';
  if(/Unterminated comment/.test(error.message))message='这段注释还没结束，请补上结尾的 */。';
  else if(/Unterminated (string|template)/.test(error.message))message='这段文字还没写完，请检查引号或反引号是否成对。';
  else if(/already been declared/.test(error.message))message='名称重复，请检查是否重复声明了变量或场景自带的参数。';
  else if(offset>=source.length)message='草稿末尾还没写完，请补全最后的语句和括号。';
  return issue(source,message,offset);
}

const named=(node,name)=>node?.type==='Identifier' && node.name===name;
const memberOwner=node=>node?.type==='MemberExpression' && !node.computed && node.object.type==='Identifier'?node.object.name:null;

function invalidObject(node,namespaces) {
  if(['Literal','ArrayExpression','ObjectExpression','TemplateLiteral'].includes(node.type) ||
    named(node,'scene') || named(node,'undefined'))return true;
  return node.type==='NewExpression' && namespaces.has(memberOwner(node.callee)) &&
    /(?:Geometry|Material|Texture|Vector[234]|Color)$/.test(node.callee.property.name);
}

function* nodes(block) {
  const stack=[block];
  while(stack.length) {
    const node=stack.pop();
    yield node;
    for(const value of Object.values(node)) {
      if(Array.isArray(value)) {
        for(const child of value)if(child?.type)stack.push(child);
      } else if(value?.type)stack.push(value);
    }
  }
}

// Strings, comments and similarly named properties must not qualify as actual
// uses of the provided APIs. This does not try to predict runtime behavior.
function inspectCalls(source,block) {
  const namespaces=new Set(['THREE']);
  for(const node of nodes(block)) {
    if(node.type==='VariableDeclarator' && node.id.type==='Identifier' && named(node.init,'THREE'))
      namespaces.add(node.id.name);
  }
  let three=false,added=false;
  for(const node of nodes(block)) {
    if(namespaces.has(memberOwner(node)))three=true;
    if(node.type==='ImportExpression')return issue(source,'场景已内置 Three.js，请移除额外的模块导入。',node.start-prefix.length);
    if(node.type==='CallExpression' || node.type==='NewExpression') {
      const {callee}=node;
      if(callee.type==='Identifier' && (namespaces.has(callee.name) || callee.name==='scene')) {
        return issue(source,'请用 new THREE.Group() 等方式创建对象，再用 scene.add(对象) 加入场景。',node.start-prefix.length);
      }
      if(memberOwner(callee)==='scene' && named(callee.property,'add')) {
        if(node.type!=='CallExpression' || !node.arguments.length || node.arguments.some(arg=>invalidObject(arg,namespaces)))
          return issue(source,'请把模型或物体组传给 scene.add()，例如 scene.add(new THREE.Group())。',node.start-prefix.length);
        added=true;
      }
    }
  }
  if(!three)return issue(source,'没有找到使用 Three.js 创建对象的代码，请检查是否已用 new THREE.Group() 等方式创建模型。');
  if(!added)return issue(source,'没有找到加入场景的操作，请用 scene.add(对象) 添加模型，避免使用 scene 的别名。');
}

export function inspectSceneDraft(source) {
  if(typeof source!=='string' || !source.trim())return issue(source,'草稿还没有代码，请先继续生成。');
  if(source.length>sourceLimit || new TextEncoder().encode(source).length>sourceLimit)
    return issue(source,'草稿超过 1 MiB，请先备份，再精简源码。');
  const forbidden=/<\/?(?:script|html)\b/i.exec(source) || /^[ \t]*(?:import|export)\b/m.exec(source);
  if(forbidden)return issue(source,'只需保留场景代码，请移除网页标签和模块导入、导出语句。',forbidden.index);
  let program;
  try {
    program=parse(prefix+source+suffix,{ecmaVersion:'latest',sourceType:'script'});
  } catch(error) {
    return syntaxIssue(source,error);
  }
  const call=program.body[0]?.expression;
  const build=call?.arguments?.[0];
  if(program.body.length!==1 || call?.type!=='CallExpression' || call.arguments.length!==1 ||
    build?.type!=='FunctionExpression' || build.body.end!==prefix.length+source.length+2)
    return issue(source,'场景函数提前结束了，请检查多余的右括号或重复的场景开头。',build?.body?.end-prefix.length-1);
  const problem=inspectCalls(source,build.body);
  if(problem)return problem;
  try {
    const project=checkFreeProject('3d',sourceProject('3d',source));
    return {ok:true,message:'语法和场景结构检查通过。可以另存为副本，再预览实际效果。',code:project.code};
  } catch(error) {
    return issue(source,error.message);
  }
}
