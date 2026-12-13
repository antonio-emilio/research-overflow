from datetime import date, timedelta
import json
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

image = Path(sys.argv[1]).resolve()
driver = Path(sys.argv[2]).resolve()
port = int(os.environ.get('PORT', '17861'))

def request(path, data=None, method=None):
    body = json.dumps(data).encode() if data is not None else None
    req = Request(f'http://127.0.0.1:{port}{path}', body, {'Content-Type': 'application/json'}, method=method)
    with urlopen(req, timeout=30) as response:
        return json.load(response)['value']

def port_ready():
    import socket
    with socket.socket() as client:
        return client.connect_ex(("127.0.0.1", port)) == 0

def wait(fn, timeout=15):
    stop = time.monotonic() + timeout
    while time.monotonic() < stop:
        if result := fn():
            return result
        time.sleep(.10)
    raise RuntimeError('Timed out waiting for browser state')

with tempfile.TemporaryDirectory(prefix='studio-scroll-native-') as tmp:
    root = Path(tmp)
    workspace = root / 'workspace'
    shutil.copytree(Path(__file__).resolve().parents[1]/'examples/demo-workspace', workspace)
    today = date.today()
    (workspace / 'tasks').mkdir(exist_ok=True)
    (workspace / 'journal/meetings').mkdir(parents=True, exist_ok=True)
    for slug, title, days, status in [('soon','Upcoming fixture',14,'Todo'),('later','Outside horizon',15,'Todo'),('done','Done fixture',1,'Done')]:
        (workspace / 'tasks' / f'{slug}.md').write_text(f'---\ntitle: {title}\nstatus: {status}\ndue: {today+timedelta(days=days)}\n---\n# Fixture\n')
    (workspace / 'journal/meetings/legacy.md').write_text(f'---\ntitle: Legacy meeting\ncreated: {today}\n---\n# Old notes\n')
    recents = root/'data'/'org.researchstudio.desktop'/'recents.json'
    recents.parent.mkdir(parents=True)
    recents.write_text(json.dumps([{'root': str(workspace), 'name': 'Scroll test'}]))
    if os.getenv('RS_TEST_LATEX'):
        (recents.parent/'tex-root').write_text(os.getenv('RS_TEX','/usr'))
    env = dict(os.environ, XDG_DATA_HOME=str(root/'data'), XDG_CONFIG_HOME=str(root/'config'),
        XDG_CACHE_HOME=str(root/'cache'), TAURI_WEBVIEW_AUTOMATION='true',
        APPIMAGE_EXTRACT_AND_RUN='1', WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS='1')
    with subprocess.Popen([str(driver), f'--port={port}'], env=env) as process:
        session = None
        try:
            wait(lambda: request('/status').get('ready') if port_ready() else False)
            response = request('/session', {'capabilities': {'alwaysMatch':
                {'webkitgtk:browserOptions': {'binary': str(image)}}}})
            session = '/session/' + response['sessionId']
            def js(script):
                return request(session + '/execute/sync', {'script': script, 'args': []})
            wait(lambda: js("return Boolean(document.querySelector('.recents button'))"))
            js("window.testErrors = []; window.addEventListener('error', e => testErrors.push(e.message)); document.querySelector('.recents button').click()")
            def text_in(selector, value):
                return js(f'return document.querySelector({json.dumps(selector)})?.innerText.includes({json.dumps(value)})')
            def click(selector, text=None):
                match = 'true' if text is None else 'b.innerText.trim() === ' + json.dumps(text)
                assert js(f"const target = [...document.querySelectorAll({json.dumps(selector)})].find(b => {match}); if (target) {{target.click();return true;}}"), (selector,text)
            def field(selector, value, event):
                assert js(f"""
                  const input = document.querySelector({json.dumps(selector)});
                  if (!input) return false;
                  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input,{json.dumps(value)});
                  input.dispatchEvent(new Event({json.dumps(event)},{{bubbles:true}}));
                  return true;
                """), selector
            wait(lambda: text_in('.upcoming-deadlines','Upcoming fixture'))
            def invoke(command, **args):
                js("window.commandResult=null; window.__TAURI_INTERNALS__.invoke("+json.dumps(command)+","+json.dumps(args)+").then(value=>window.commandResult={ok:true,value}).catch(error=>window.commandResult={error})")
                result=wait(lambda:js('return window.commandResult'))
                assert result.get('ok'),result
                return result.get('value')
            if os.getenv("RS_TEST_SCIENCE"):
                exec(Path(__file__).with_name("science-desktop.py").read_text())
                sys.exit(0)
            query=invoke('create_bibliography_query',name='Algorithm review',database='Local',expression='transform')
            batch=dict(filename='transform.bib',date=str(today),contents='@article{research2026,title={Transform research},author={Test, Author},year={2026}}')
            preview=invoke('preview_bibliography_run',id=query['id'],batch=batch)
            invoke('commit_bibliography_run',id=query['id'],batch=batch,signature=preview['signature'])
            paper=next(n for n in invoke('list_papers') if n['title']=='Transform research')
            folder=workspace/'literature'/'papers'/paper['id']
            pdf=folder/'original.pdf'
            subprocess.run(['node','--input-type=module','-e',"""
                import {PDFDocument} from 'pdf-lib'
                import fs from 'node:fs'
                const doc = await PDFDocument.create()
                doc.addPage().drawText('Historical paper')
                fs.writeFileSync(process.argv[1], await doc.save())
            """,str(pdf)],check=True)
            checksum=hashlib.sha256(pdf.read_bytes()).hexdigest()
            paper['checksum']=checksum
            (folder/'paper.yaml').write_text(json.dumps(paper))
            (folder/'annotations.json').write_text(json.dumps([dict(id="past",paperId=paper["id"],date=str(today),kind="highlight",page=1,checksum=checksum,rectangles=[[.1,.1,.3,.2]],text="Historical highlight",comment="Evidence")]))
            project=invoke('create_project',name='Algorithm prototype',mode='files',date=str(today))
            invoke('git_action',action='init',argument='')
            for k,v in [('user.name','Test'),('user.email','test@example.invalid')]:
                subprocess.run(['git','config',k,v],cwd=workspace,check=True)
            (workspace/'projects'/project['folder']/'files'/'algorithm.py').write_text('print(42)')
            commit=invoke('git_action',action='commit-all',argument='Implementation')
            def note(path,identifier,title,kind,link,extra=''):
                invoke('save_file',path=path,text=f'---\nid: {identifier}\ntitle: {title}\ntype: {kind}\n{extra}---\n[[{link}]]',revision=None)
            note('knowledge/transform.md','transform','Transform concept','concept',paper['id'])
            note('knowledge/method.md','method','Method note','note','transform')
            note('experiments/run.md','run','Experiment run','experiment',project['id'],f'commit: {commit.strip()}\n')
            note('experiments/result.md','result','Result table','result','run')
            note('publications/paper.md','pub','Publication draft','publication','result')
            note('tasks/follow.md','follow','Follow-up task','task','pub')
            def active(selector):
                return '.pane:not([hidden]) ' + selector
            def button(label):
                click(active('button'),label)
            def shown(label):
                return text_in('.pane:not([hidden])',label)
            def module(name):
                click('.activity-bar button[title="'+name+'"]')
            if os.getenv('RS_TEST_LATEX'):
                exec(Path(__file__).with_name('latex-desktop.py').read_text())
                assert article.exists()
            module('Research Roadmap')
            wait(lambda:shown('Create roadmap'))
            field('input[name=title]','Doctoral research','input')
            field('select[name=template]','Three-year PhD','change')
            button('Create roadmap')
            wait(lambda:shown('Literature review'))
            plan_file=next(workspace.glob('roadmaps/*/plan.json'))
            def plan():
                return json.loads(plan_file.read_text())
            assert len(plan()['items'])==6
            js("window.confirm=()=>true")
            def drag(selector, delta):
                x,y=js("const r=document.querySelector("+json.dumps(selector)+").getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]")
                request(session+'/actions',dict(actions=[dict(type='pointer',id='mouse',parameters=dict(pointerType='mouse'),actions=[
                  dict(type='pointerMove',duration=50,x=x,y=y),dict(type='pointerDown',button=0),
                  dict(type='pointerMove',duration=300,x=x+delta,y=y),dict(type='pointerUp',button=0)])]))
            bar='.time-bar[title^="Literature review"]'
            original=plan()['items'][1]
            drag(bar,20)
            wait(lambda:shown('Schedule conflicts'))
            button('Cancel')
            assert plan()['items'][1]==original
            drag(bar,-18)
            wait(lambda:plan()['items'][1]['start']!=original['start'])
            moved=plan()['items'][1]
            drag(bar+' b:last-of-type',-15)
            wait(lambda:plan()['items'][1]['end']!=moved['end'])
            assert plan()['items'][1]['start']==moved['start']
            print('Pointer movement and resize passed',flush=True)
            button('+ Item')
            field('.plan-inspector label input','Hardware studies','input')
            field('.plan-inspector label select','Work package','change')
            field('.plan-inspector label:nth-of-type(3) select',plan()['items'][0]['id'],'change')
            field('input[placeholder^="Find tasks"]','Follow-up task','input')
            wait(lambda:shown('+ Follow-up task'))
            js("Array.from(document.querySelectorAll('.plan-inspector button')).find(b=>b.innerText.includes('Follow-up task')).click()")
            button('Save item')
            wait(lambda:len(plan()['items'])==7)
            assert plan()['items'][-1]['links']==['follow']
            button('Baseline')
            field('input[placeholder="Baseline name"]','Original plan','input')
            button('Preserve baseline')
            wait(lambda:list(workspace.glob('roadmaps/*/baselines/*.json')))
            wait(lambda:shown('Schedule variance'))
            js("document.querySelector('[title=\"Final review\"]').click()")
            js("window.confirm=()=>true")
            if os.getenv('RS_TEST_LATEX'):
                field('input[placeholder^="Find tasks"]','Local paper','input')
                wait(lambda:shown('+ Local paper'))
                js("Array.from(document.querySelectorAll('.plan-inspector button')).find(b=>b.innerText.includes('+ Local paper')).click()")
            field('input[list=plan-status]','Completed','input')
            button('Save item')
            wait(lambda:shown('Enable Git for snapshots'))
            button('Enable Git for snapshots')
            wait(lambda:shown('Review and create'))
            click('.snapshot-form input[type=checkbox]')
            field('input[placeholder="Commit message"]','Milestone validated','input')
            button('Review and create')
            wait(lambda:shown('Open historical workspace'))
            first=invoke('research_history',request={'action':'catalog'})[0]
            assert 'Final review' in first['title']
            print('Plan, baseline, milestone and tag passed',flush=True)
            if os.getenv('RS_TEST_LATEX'):
                assert metadata.parent.name in first['links']
                article.write_text(article.read_text()+'\n% subsequent changes\n')
            note('experiments/second.md','second','Second experiment','experiment','result')
            module('Research Roadmap')
            wait(lambda:shown('Baseline'))
            button('Baseline')
            field('input[placeholder="Baseline name"]','Revision','input')
            button('Preserve baseline')
            wait(lambda:len(list(workspace.glob('roadmaps/*/baselines/*.json')))==2)
            commit=invoke('git_action',action='commit-all',argument='Revised plan').strip()
            second=invoke('research_history',request={'action':'create','item':dict(first,tag='research/revised',commit=commit,title='Revision')})
            assert second['commit']!=first['commit']
            (workspace/'knowledge/method.md').write_text('Uncommitted changes')
            (folder/'annotations.json').write_text('[]')
            pdf.write_bytes(b'changed')
            def working():
                return subprocess.check_output(['git','status','--porcelain'],cwd=workspace),subprocess.check_output(['git','ls-files','--stage'],cwd=workspace),(workspace/'knowledge/method.md').read_bytes()
            before=working()
            module('Research Snapshots')
            wait(lambda:shown('Open historical workspace'))
            wait(lambda:shown('Revision'))
            js("Array.from(document.querySelectorAll('.snap-timeline button')).find(b=>b.innerText.includes('Final review')).click()")
            button('Open historical workspace')
            wait(lambda:shown('HISTORICAL WORKSPACE'))
            button('Roadmap')
            wait(lambda:shown('Hardware studies'))
            button('Graph')
            wait(lambda:js("return !!document.querySelector('.pane:not([hidden]) .kg-canvas canvas')"))
            button('Literature')
            button(str(pdf.relative_to(workspace)))
            wait(lambda:js("return !!document.querySelector('.pane:not([hidden]) .page-layers canvas') && !!document.querySelector('[data-mark=past]')"))
            assert shown('Original verified')
            assert not shown('Export flattened PDF')
            print('Historical PDF and highlight passed',flush=True)
            button('Files')
            if os.getenv('RS_TEST_LATEX'):
                button(str(article.relative_to(workspace)))
                wait(lambda:shown('Additional result'))
                assert not shown('subsequent changes')
                assert 'subsequent changes' in article.read_text()
                print('Historical submission source and milestone association passed',flush=True)
            button('knowledge/method.md')
            wait(lambda:shown('transform'))
            assert not shown('Uncommitted changes')
            button('Compare')
            field(active('input[placeholder^="Commit hash"]'),commit,'input')
            button('Compare revisions')
            wait(lambda:shown('Second experiment'))
            assert before==working()
            restored=root/'restored'
            subprocess.run(['git','clone',str(workspace),str(restored)],check=True)
            assert subprocess.check_output(['git','tag'],cwd=restored).count(b'research/')==2
            assert len(list(restored.glob('roadmaps/*/baselines/*.json')))==2
            assert not js('return window.testErrors')
            print('Two snapshots, historical graph, roadmap, note, comparison, clone and isolation passed',flush=True)
        except Exception:
            if session: print(js("return [document.body.innerText.slice(-1900),window.testErrors]"),flush=True)
            raise
        finally:
            if session:
                request(session, method='DELETE')
            process.terminate()
