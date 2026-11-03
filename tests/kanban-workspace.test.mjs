import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function workspace() {
  const nodes = new Map();
  const $ = id => { if (!nodes.has(id)) nodes.set(id, {value:'',hidden:false,textContent:'',setAttribute(){},close(){this.closed=true;}}); return nodes.get(id); };
  const board = {id:'giftin',name:'Giftin',labelDefs:[{id:'ui',name:'Design'}],columns:[{id:'todo',name:'To Do',cards:[{id:'one',title:'Snoopy',description:'Birthday page',priority:'high',labelIds:['ui']}]},{id:'done',name:'Done',cards:[{id:'two',title:'Launch',priority:'low'}]}]};
  let saves=0;
  const state={boards:[board],activeBoardId:'giftin',allProjects:true};
  const context=vm.createContext({$,state,Date,crypto:{randomUUID:()=> 'new-card'},getBoard:id=>state.boards.find(b=>b.id===id),getActiveBoard:()=>board,getExternalTasks:()=>[{title:'External task',done:true}],saveState:()=>saves++,render(){},showToast(){}});
  vm.runInContext(readFileSync(new URL('../public_html/kanban/assets/scripts/workspace.js',import.meta.url),'utf8'),context);
  return {context,state,board,$,get saves(){return saves;},run:script=>vm.runInContext(script,context)};
}
test('search includes project and labels, combines with priority, and leaves saved cards unchanged',()=>{
  const w=workspace(),before=JSON.stringify(w.state);
  w.run("kanbanFilters.query='design'; kanbanFilters.priority='high'");
  assert.equal(w.run('kanbanMatches(state.boards[0].columns[0].cards[0],state.boards[0])'),true);
  w.run("kanbanFilters.query='GIFTIN'");assert.equal(w.run('kanbanMatches(state.boards[0].columns[0].cards[0],state.boards[0])'),true);
  w.run("kanbanFilters.priority='low'");assert.equal(w.run('kanbanMatches(state.boards[0].columns[0].cards[0],state.boards[0])'),false);
  assert.equal(JSON.stringify(w.state),before);assert.equal(w.saves,0);
});
test('completion includes external tasks and filtered results keep the full progress denominator',()=>{
  const w=workspace();w.run("kanbanFilters.query='Snoopy'; updateKanbanOverview()");
  assert.equal(w.$('boardSummary').textContent,'1 of 3 cards');
  assert.equal(w.$('kanbanProgressLabel').textContent,'2/3 complete');
  assert.equal(w.$('kanbanProgress').value,2/3);
});
test('new cards only save to an existing explicit destination with a nonempty title',()=>{
  const w=workspace();w.$('quickCardProject').value='giftin';w.$('quickCardList').value='missing';w.$('quickCardTitle').value='Draft';
  w.run('saveQuickCard({preventDefault(){}})');assert.equal(w.saves,0);
  w.$('quickCardList').value='todo';w.$('quickCardTitle').value='   ';
  w.run('saveQuickCard({preventDefault(){}})');assert.equal(w.saves,0);
  w.$('quickCardTitle').value='  Next step  ';w.$('quickCardDescription').value='Details';w.$('quickCardPriority').value='medium';
  w.run('saveQuickCard({preventDefault(){}})');
  assert.equal(w.saves,1);assert.equal(w.board.columns[0].cards[1].title,'Next step');
  assert.equal(w.board.columns[1].cards.length,1);assert.equal(w.$('quickCardModal').closed,true);assert.equal(w.state.allProjects,true);
});
