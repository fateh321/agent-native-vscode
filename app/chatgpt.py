"""Questions from a chat to the user's own ChatGPT, asked in Library's browser tab.

An agent's tool (chatgpt_tool.py) leaves a question here. The app window picks it up, types it into
the ChatGPT tab the user signed in to (chatgpt.cjs), and reports back. Each project keeps to one
ChatGPT chat, so its context keeps building, and every question and answer is saved word for word
in the project's chatgpt folder, whatever the agent does with it.
"""
import datetime
import json
import os
import re
import threading
import time
import uuid

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
CHATS = os.path.join(DATA, 'chatgpt.json')   # project folder -> its ChatGPT chat and the file that keeps it
UPLOADS = os.path.join(DATA, 'execution', 'attachments')  # Files the user put into a chat (broker.py).
LINK = re.compile(r'https://(?:www\.)?(?:chatgpt\.com|chat\.openai\.com)/((?:g/[\w%-]+/)?c/[\w-]{8,100})(?=$|[/?#])', re.ASCII)
CHAT_URL = re.compile(r'https://chatgpt\.com/(?:g/[\w%-]+/)?c/[\w-]{8,100}', re.ASCII)
MAX_MESSAGE, MAX_FILES, MAX_FILE = 200_000, 10, 100 * 1024 * 1024
POLL = 15        # seconds one request may be held open
PICKUP = 25      # a question no window takes in this time: the app is closed
SILENT = 60      # a window that took a question reports every few seconds; after this it is gone
LEFT = 10        # the agent's tool asks for the result every second; after this it is gone too
BEGIN = 5        # a window that is handed a question answers at once, unless it was closed a moment ago
KEEP = 3600
REMEMBER = 200   # answers per project whose chat can still be found (page)
# Kept back even inside a project: passwords and keys.
SECRET = re.compile(r'(^|/)(\.env[^/]*|\.git|\.ssh|\.aws|\.gnupg|\.netrc|\.npmrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)[^/]*|credentials[^/]*|[^/]*\.(pem|key|p12|pfx|keychain(-db)?))(/|$)', re.I)

_changed = threading.Condition()
_jobs = {}       # id -> job
_windows = {}    # window id -> when it last asked for work
_owner = {}      # project folder -> the window that has its ChatGPT tab


class Refused(ValueError):
    """The question cannot be taken. The message is for the agent and the user."""


# ---------------------------------------------------------------- what is kept
def _load():
    try:
        with open(CHATS) as handle:
            value = json.load(handle)
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def _keep(folder, **fields):
    with _changed:
        rows = _load()
        rows[folder] = {**(rows.get(folder) or {}), **fields}
        os.makedirs(DATA, exist_ok=True)
        temporary = f'{CHATS}.{uuid.uuid4().hex[:8]}.tmp'
        with open(temporary, 'w') as handle:
            json.dump(rows, handle, indent=1, ensure_ascii=False)
        os.replace(temporary, CHATS)


def _file(folder, title, at):
    """A new file for a new ChatGPT chat: chatgpt/2026-12-30-funding-caps.md, never one that exists."""
    words = re.sub(r'[^\w]+', '-', title.lower()).strip('-_')[:50].strip('-_') or 'chat'
    base = os.path.join(folder, 'chatgpt', f'{at:%Y-%m-%d}-{words}')
    for n in range(1, 1000):
        path = base + (f'-{n}' if n > 1 else '') + '.md'
        if not os.path.lexists(path):
            return path
    raise OSError('too many files with this name')


def _save(job, heading, body, **fields):
    """Add one question or answer to the project's file. A save that fails is reported, never hidden."""
    try:
        at = datetime.datetime.now()
        row = _load().get(job['folder']) or {}
        path = job.get('file') or (not job['new_chat'] and row.get('file')) or ''
        if not path or not os.path.isfile(path):
            path = _file(job['folder'], (job['message'] or job['question']).strip().split('\n')[0] or 'chat', at)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            own = os.path.join(os.path.dirname(path), '.gitignore')
            if not os.path.lexists(own):
                with open(own, 'x', encoding='utf-8') as handle:
                    handle.write('# These chats are private, so git leaves them out. Delete this file to keep them in git.\n*\n')
            with open(path, 'x', encoding='utf-8') as handle:
                handle.write('# ChatGPT\n\nWord for word, as sent and received.\n')
        with open(path, 'a', encoding='utf-8') as handle:
            handle.write(f'\n## {heading} · {at:%Y-%m-%d %H:%M}\n\n{body.strip()}\n')
        job['file'] = path
        _keep(job['folder'], file=path, **fields)
        job.pop('save_error', None)
    except OSError as error:
        job['save_error'] = f'It could not be saved in the project: {error.strerror or error}'


# ---------------------------------------------------------------- from the agent's tool
def _folder(value):
    folder = os.path.realpath(str(value or ''))
    if not value or not os.path.isabs(str(value)) or not os.path.isdir(folder):
        raise Refused('This chat has no project folder on this Mac.')
    return folder


def _files(folder, names):
    if not isinstance(names, list) or not all(isinstance(name, str) and name for name in names):
        raise Refused('files must be a list of paths.')
    if len(names) > MAX_FILES:
        raise Refused(f'ChatGPT takes at most {MAX_FILES} files with one message.')
    found, uploads = [], os.path.realpath(UPLOADS)
    # A chat that runs in the home folder has no project: everything on this Mac would be inside it.
    roots = [uploads] if os.path.commonpath([folder, os.path.realpath(os.path.expanduser('~'))]) == folder else [folder, uploads]
    for name in names:
        path = os.path.realpath(os.path.join(folder, os.path.expanduser(name)))
        # Only what belongs to this project, or what the user put into a chat, may leave this Mac.
        if not any(os.path.commonpath([root, path]) == root for root in roots):
            raise Refused(f'{name} is outside this project. Copy it into the project folder first.' if folder in roots else
                          'This chat runs in the home folder, not in a project. Only files the user attached to the chat can be sent.')
        if SECRET.search(os.path.relpath(path, folder)) and not path.startswith(uploads + os.sep):
            raise Refused(f'{name} can hold passwords or keys, so it is never sent.')
        if not os.path.isfile(path):
            raise Refused(f'{name} was not found.')
        if os.path.getsize(path) > MAX_FILE:
            raise Refused(f'{name} is larger than {MAX_FILE // 1024 // 1024} MB.')
        found.append(path)
    return found


def _link(value):
    """The address of a chat the user already has, without what a browser adds to it."""
    value = str(value or '').strip()
    found = LINK.match(value)
    if found:
        return 'https://chatgpt.com/' + found[1]
    if '/share/' in value:
        raise Refused('This is a link to a shared copy, which cannot be continued. Open the chat itself on chatgpt.com and copy the address from the top of the browser.')
    raise Refused('This is not the link of a ChatGPT chat. It looks like https://chatgpt.com/c/… : open the chat on chatgpt.com and copy the address from the top of the browser.')


def _expire(now):
    """Called with the lock held: give up on what no window will finish, forget what is long over."""
    for job in list(_jobs.values()):
        if job['state'] == 'waiting' and not job['behind'] and now - job['queued'] > PICKUP:
            _finish(job, 'failed', 'Library’s window did not take the question. Open the Library app and ask again. Nothing was sent.')
        elif job['state'] == 'running' and not job['begun'] and now - job['heard'] > BEGIN:
            # Nothing can have happened yet: the next window gets it.
            _windows.pop(job['window'], None)
            _owner.pop(job['folder'], None)
            job.update(state='waiting', window='', queued=now)
            _changed.notify_all()
        elif job['state'] == 'running' and now - job['heard'] > SILENT:
            _finish(job, 'failed', 'Library’s window closed before the answer was complete. ' + (
                'The question was sent: use read to get the answer, do not send it again.' if job['sent'] else
                'The question may have been sent: use read before asking again.' if job['stage'] == 'sending' else 'Nothing was sent.'))
        elif job['state'] in ('done', 'failed') and now - job['heard'] > KEEP:
            del _jobs[job['id']]
        if job['state'] in ('waiting', 'running') and now - job['asker'] > LEFT:
            _stop(job)
    for job in _jobs.values():
        behind = any(other['folder'] == job['folder'] and other['order'] < job['order'] and other['state'] in ('waiting', 'running')
                     for other in _jobs.values())
        if job['behind'] and not behind:
            job['queued'] = now
        job['behind'] = behind


def _stop(job):
    """A question that was not sent yet never will be. One that was sent is still answered and saved."""
    if job['sent']:
        return
    job['cancelled'] = True
    if job['state'] == 'waiting':
        _finish(job, 'failed', 'Stopped before it was sent.')


def _finish(job, state, error=''):
    job.update(state=state, error=error, heard=time.monotonic())
    if job['stage'] == 'sending' or job['sent']:
        _keep(job['folder'], open=None)
    if job['kind'] == 'use' and state == 'failed':
        # What was asked after the switch was meant for the other chat.
        for other in list(_jobs.values()):
            if other['folder'] == job['folder'] and other['order'] > job['order'] and other['state'] == 'waiting' and other['kind'] != 'use':
                _finish(other, 'failed', 'The ChatGPT chat of the link was not opened, so this was not sent to any chat.')
    _changed.notify_all()


def _find(job_id):
    """A job by its id. One that was already on its way when the service restarted is picked up where it was."""
    if job_id in _jobs or not job_id:
        return _jobs.get(job_id)
    for folder, row in _load().items():
        held = row.get('open')
        if held and held.get('id') == job_id:
            now = time.monotonic()
            _jobs[job_id] = {**_NEW, **held, 'folder': folder, 'order': 0, 'state': 'running', 'begun': True, 'queued': now, 'heard': now, 'asker': now}
            return _jobs[job_id]


_NEW = {'kind': 'ask', 'link': '', 'title': '', 'before': '', 'files': [], 'fresh': False, 'new_chat': False, 'state': 'waiting', 'behind': False, 'begun': False, 'window': '',
        'sent': False, 'stage': '', 'answer': '', 'question': '', 'level': '', 'error': ''}


def ask(body):
    """Take a question (or a look at the last answer, or the link of a chat to continue in). Returns its id at once."""
    try:
        folder = _folder(body.get('folder'))
        kind = body.get('kind') if body.get('kind') in ('read', 'use') else 'ask'
        link = _link(body.get('link')) if kind == 'use' else ''
        message = body.get('message') if kind == 'ask' else ''
        if kind == 'ask' and (not isinstance(message, str) or not message.strip()):
            raise Refused('There is no message to send.')
        if len(message) > MAX_MESSAGE:
            raise Refused('The message is too long for ChatGPT. Put the long part in a file and attach it.')
        files = _files(folder, body.get('files') or [])
        url = (_load().get(folder) or {}).get('url') or ''
        if kind == 'read' and not url:
            raise Refused('This project has no ChatGPT chat yet.')
    except Refused as error:
        return {'ok': False, 'error': str(error)}, 400
    now = time.monotonic()
    with _changed:
        _expire(now)
        # A question that was on its way when the service restarted comes first, also when nobody has spoken of it yet.
        _find(((_load().get(folder) or {}).get('open') or {}).get('id'))
        job = {**_NEW, 'id': uuid.uuid4().hex, 'order': time.monotonic_ns(), 'kind': kind, 'folder': folder, 'link': link, 'message': message, 'files': files,
               'fresh': kind == 'ask' and bool(body.get('new_chat')), 'queued': now, 'heard': now, 'asker': now}
        _jobs[job['id']] = job
        _expire(now)
        _changed.notify_all()
    return {'ok': True, 'id': job['id']}


def result(query):
    """How a question stands, at once or after waiting up to that many seconds for its end."""
    until = time.monotonic() + min(POLL, max(0, float(query.get('wait') or 0)))
    with _changed:
        while True:
            job = _find(query.get('id'))
            if job:
                job['asker'] = time.monotonic()
            _expire(time.monotonic())
            if not job:
                # What was on its way is kept on disk (_find), so this one was not sent, and the window will not send it any more.
                return {'ok': False, 'error': 'Library restarted before the question was sent. Nothing was sent or changed: try again.'}, 404
            if job['state'] in ('done', 'failed') or time.monotonic() >= until:
                return {'ok': True, **{key: job.get(key) for key in ('state', 'stage', 'sent', 'answer', 'question', 'title', 'before', 'level', 'error', 'file', 'save_error')}}
            _changed.wait(min(1, max(.01, until - time.monotonic())))


def cancel(body):
    """The agent stopped waiting. A question that was not sent yet never will be."""
    with _changed:
        job = _jobs.get(body.get('id'))
        if job and job['state'] in ('waiting', 'running'):
            _stop(job)
    return {'ok': True}


# ---------------------------------------------------------------- from the app's window
def work(query):
    """The next question for this window. Held open while there is none."""
    window = str(query.get('window') or '')[:80]
    until = time.monotonic() + min(POLL, max(0, float(query.get('wait') or 0)))
    with _changed:
        while True:
            now = time.monotonic()
            _windows[window] = now
            for old in [w for w, seen in _windows.items() if now - seen > 300]:
                del _windows[old]
            _expire(now)
            for job in sorted((j for j in _jobs.values() if j['state'] == 'waiting' and not j['behind']), key=lambda j: j['order']):
                owner = _owner.get(job['folder'])
                # The window that already shows this project's ChatGPT tab goes first, while it is there.
                if owner and owner != window and now - _windows.get(owner, 0) < POLL + 5 and now - job['queued'] < 3:
                    continue
                # Decided now: a question asked a moment earlier may have started the project's chat.
                url = '' if job['fresh'] else job['link'] or (_load().get(job['folder']) or {}).get('url') or ''
                job.update(state='running', window=window, heard=now, begun=False, new_chat=job['kind'] == 'ask' and not url)
                _owner[job['folder']] = window
                return {'ok': True, 'job': {**{key: job[key] for key in ('id', 'kind', 'message', 'files')}, 'url': url}}
            if now >= until:
                return {'ok': True, 'job': None}
            _changed.wait(min(1, max(.01, until - now)))


def report(body):
    """What the window did: stage changes, 'sent' once the question is out, then the answer or the reason there is none."""
    with _changed:
        _expire(time.monotonic())
        job = _find(body.get('id'))
        if not job or job['state'] != 'running' or job.get('window') != body.get('window'):
            return {'ok': True, 'gone': True}
        job.update(heard=time.monotonic(), begun=True)
        stage = str(body.get('stage') or job['stage'])[:40]
        if stage == 'sending' and job['stage'] != stage and not job.get('cancelled'):
            # From here on it may be out: a restart of this service must not forget it.
            _keep(job['folder'], open={key: job[key] for key in ('id', 'window', 'kind', 'message', 'files', 'new_chat', 'stage')} | {'stage': stage})
        job['stage'] = stage
        url = str(body.get('url') or '')
        url = url if CHAT_URL.fullmatch(url) else ''
        if body.get('sent') and not job['sent']:
            job['sent'] = True
            names = ''.join(f'\n\nFile: {os.path.relpath(path, job["folder"]) if path.startswith(job["folder"] + os.sep) else os.path.basename(path)}' for path in job['files'])
            # A new chat replaces the old one only now that it exists; its address may follow a moment later.
            _save(job, 'Asked', job['message'] + names, **({'url': url} if url or job['new_chat'] else {}), answer='')
            held = (_load().get(job['folder']) or {}).get('open')
            if held:
                _keep(job['folder'], open={**held, 'sent': True, 'file': job.get('file')})
        elif url and job['sent'] and url != (_load().get(job['folder']) or {}).get('url'):
            _keep(job['folder'], url=url)
        if body.get('done'):
            answer, level, mark = str(body.get('answer') or ''), str(body.get('level') or '')[:60], str(body.get('answer_id') or '')[:100]
            job.update(answer=answer, level=level, question=str(body.get('question') or '')[:300])
            if job['kind'] == 'use' and job.get('cancelled'):
                _finish(job, 'failed', 'Stopped. The project stays with the chat it had.')
                return {'ok': True}
            if job['kind'] == 'use':
                _use(job, str(body.get('title') or '')[:200])
            elif job['kind'] == 'ask' or not mark or mark != (_load().get(job['folder']) or {}).get('answer'):
                # An empty mark: the question of ours that is still open is in the file already.
                if job['kind'] == 'read' and (_load().get(job['folder']) or {}).get('answer') and str(body.get('question') or '').strip():
                    _save(job, 'Asked in ChatGPT', str(body['question']))
                row = _load().get(job['folder']) or {}
                bare = re.sub(r'\s+', '', answer)
                held = {'url': url or row.get('url') or '', 'head': bare[:80], 'tail': bare[-80:]}
                _save(job, 'ChatGPT' + (f' ({level})' if level else ''), answer, answer=mark, answers=[*(row.get('answers') or []), held][-REMEMBER:])
            else:
                job['file'] = (_load().get(job['folder']) or {}).get('file')
            _finish(job, 'done')
        elif body.get('error'):
            _finish(job, 'failed', str(body['error'])[:600])
        return {'ok': True, 'cancelled': bool(job.get('cancelled')) and not job['sent']}


def _begins(text, answer):
    """Whether the text starts with this short answer, alone on its lines: the agent's own words can follow below."""
    letters = 0
    for i, letter in enumerate(str(text or '')):
        letters += not letter.isspace()
        if letters == len(answer):
            return re.sub(r'\s+', '', text[:i + 1]) == answer and bool(re.match(r'[ \t]*(\n|$)', text[i + 1:]))
    return False


def page(query):
    """For a chat that shows the ChatGPT page itself: the chat being asked right now, and the one that gave the answer which
    starts with \"head\" (without spaces), with its end, because the agent can have written more below it."""
    try:
        folder = _folder(query.get('folder'))
    except Refused:
        return {'ok': True, 'url': ''}
    row = _load().get(folder) or {}
    with _changed:
        asking = next((job for job in _jobs.values() if job['folder'] == folder and job['state'] == 'running' and job['sent']), None)
    head = re.sub(r'\s+', '', str(query.get('head') or ''))[:80]
    found = [held for held in row.get('answers') or [] if held['head'] and (held['head'] == head or len(held['head']) < 80 and _begins(query.get('head'), held['head']))]
    # The best first: answers can begin alike, and then the chat tells them apart by their ends.
    found = [held for _, held in sorted(enumerate(found), key=lambda pair: (len(pair[1]['head']), pair[0]), reverse=True)][:8]
    return {'ok': True, 'url': row.get('url') or '', 'asking': bool(asking and row.get('url')), 'stage': asking['stage'] if asking else '',
            'answers': [{'url': held['url'], 'tail': held['tail']} for held in found if held['url']]}


def _use(job, title):
    """The chat opened: from now on this project continues there, with a file of its own."""
    row = _load().get(job['folder']) or {}
    same = row.get('url') and row['url'].rsplit('/', 1)[1] == job['link'].rsplit('/', 1)[1]
    job.update(title=title, before='' if same else row.get('url') or '')
    if not same:
        # Any mark but an empty one: the last question of that chat is not in our file yet (report).
        _keep(job['folder'], url=job['link'], file='', answer='linked')


ROUTES = {('POST', '/api/chatgpt/ask'): lambda handler, query, body: ask(body),
          ('GET', '/api/chatgpt/result'): lambda handler, query, body: result(query),
          ('POST', '/api/chatgpt/cancel'): lambda handler, query, body: cancel(body),
          ('GET', '/api/chatgpt/page'): lambda handler, query, body: page(query),
          ('GET', '/api/chatgpt/work'): lambda handler, query, body: work(query),
          ('POST', '/api/chatgpt/report'): lambda handler, query, body: report(body)}
