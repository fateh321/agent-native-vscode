import json
import os
import subprocess
import sys
import threading
import tomllib
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import broker
import chatgpt_tool
import steps

FOLDER = '/work/perps "v2" é 🚀'


class Service(BaseHTTPRequestHandler):
    """A stand-in for the Library service: answers from a list of states."""
    def log_message(self, *args):
        pass

    def reply(self, value, code=200):
        body = json.dumps(value).encode()
        self.send_response(code)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.seen.append((self.path, body))
        self.reply({'ok': True, 'id': 'job'} if body.get('message') != 'refused' else {'ok': False, 'error': 'Too long.'}, 200 if body.get('message') != 'refused' else 400)

    def do_GET(self):
        states = self.server.states
        self.reply(states.pop(0) if len(states) > 1 else states[0])


class ChatGPTToolTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Service)
        self.server.seen, self.server.states = [], []
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def start(self):
        process = subprocess.Popen([sys.executable, chatgpt_tool.__file__, str(self.server.server_port), FOLDER], stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8')
        self.addCleanup(lambda: (process.kill(), process.wait(), process.stdin.close(), process.stdout.close(), process.stderr.close()))
        return process

    @staticmethod
    def send(process, **message):
        process.stdin.write(json.dumps({'jsonrpc': '2.0', **message}) + '\n')
        process.stdin.flush()

    def call(self, name='ask', **arguments):
        process = self.start()
        self.send(process, id=1, method='tools/call', params={'name': name, 'arguments': arguments, '_meta': {'progressToken': 7}})
        notes = []
        for line in process.stdout:
            message = json.loads(line)
            if message.get('id') == 1:
                return message['result'], notes
            notes.append(message['params']['message'])

    def test_the_answer_comes_back_alone_and_word_for_word(self):
        self.server.states[:] = [{'ok': True, 'state': 'waiting'}, {'ok': True, 'state': 'running', 'stage': 'login'},
                                 {'ok': True, 'state': 'done', 'answer': 'Exact $x$\n\n— é', 'level': '6.2 Extra High', 'file': '/work/chatgpt/a.md'}]
        result, notes = self.call(message='What if é?', files=['a.pdf'], new_chat=True)
        self.assertEqual((result['isError'], result['content'][0]), (False, {'type': 'text', 'text': 'Exact $x$\n\n— é'}))
        self.assertIn('/work/chatgpt/a.md', result['content'][1]['text'])
        self.assertEqual(notes, ['Waiting for ChatGPT', 'Waiting for you to log in to ChatGPT in its tab'])
        self.assertEqual(self.server.seen, [('/api/chatgpt/ask', {'kind': 'ask', 'folder': FOLDER, 'message': 'What if é?', 'link': None, 'files': ['a.pdf'], 'new_chat': True})])

    def test_a_very_long_answer_is_not_passed_off_as_whole(self):
        answer = 'x' * chatgpt_tool.WHOLE + 'the end'
        self.server.states[:] = [{'ok': True, 'state': 'done', 'answer': answer, 'file': '/work/chatgpt/a.md'}]
        text, note = (part['text'] for part in self.call(message='x')[0]['content'])
        self.assertTrue(answer.startswith(text) and chatgpt_tool.WHOLE * .85 < len(text) < chatgpt_tool.WHOLE)
        self.assertEqual(len(chatgpt_tool.beginning('漢' * 11000)), 11000)
        self.assertLess(len(chatgpt_tool.beginning('漢' * 29000)), 12001)
        self.assertTrue('only the first' in note and '/work/chatgpt/a.md' in note)
        self.server.states[:] = [{'ok': True, 'state': 'done', 'answer': answer, 'save_error': 'It could not be saved'}]
        self.assertEqual(self.call(message='x')[0]['content'][0]['text'], answer)

    def test_a_chat_the_user_already_has(self):
        self.server.states[:] = [{'ok': True, 'state': 'done', 'title': 'Perps\nbrainstorm', 'question': 'What about caps?', 'before': 'https://chatgpt.com/c/old'}]
        result, _ = self.call('use_chat', link='https://chatgpt.com/c/mine')
        text, = (part['text'] for part in result['content'])
        self.assertTrue(all(part in text for part in ('Perps brainstorm', 'What about caps?', 'https://chatgpt.com/c/old')))
        self.assertEqual((self.server.seen[0][1]['kind'], self.server.seen[0][1]['link']), ('use', 'https://chatgpt.com/c/mine'))

    def test_codex_is_told_how_to_wait(self):
        for more, there in ((['codex'], True), ([], False)):
            out = subprocess.run([sys.executable, chatgpt_tool.__file__, '1', FOLDER, *more], capture_output=True, text=True, timeout=20,
                                 input='{"id": 1, "method": "initialize"}\n{"id": 2, "method": "tools/list"}\n').stdout
            self.assertEqual(out.count('yield_time_ms') > 0, there)

    def test_a_failure_is_told_as_it_is(self):
        self.assertEqual(self.call(message='refused')[0], {'content': [{'type': 'text', 'text': 'Too long.'}], 'isError': True})
        self.server.states[:] = [{'ok': True, 'state': 'failed', 'error': 'The question was sent: use read.'}]
        self.assertEqual(self.call('read')[0]['content'][0]['text'], 'The question was sent: use read.')
        self.server.states[:] = [{'ok': True, 'state': 'done', 'answer': 'x', 'save_error': 'It could not be saved: disk full'}]
        self.assertIn('disk full', self.call(message='x')[0]['content'][1]['text'])
        self.server.states[:] = [{'ok': True, 'state': 'done', 'answer': 'x', 'question': 'An older question'}]
        self.assertIn('An older question', self.call('read')[0]['content'][1]['text'])

    def test_stopping_the_agent_stops_the_question(self):
        for stop in ('cancel', 'close'):
            self.server.seen.clear()
            self.server.states[:] = [{'ok': True, 'state': 'waiting'}]
            process = self.start()
            self.send(process, id=5, method='tools/call', params={'name': 'ask', 'arguments': {'message': 'x'}, '_meta': {'progressToken': 1}})
            process.stdout.readline()
            if stop == 'cancel':
                self.send(process, method='notifications/cancelled', params={'requestId': 5})
            process.stdin.close()
            process.wait(10)
            self.assertEqual(self.server.seen[-1], ('/api/chatgpt/cancel', {'id': 'job'}), stop)

    def test_the_server_speaks_mcp(self):
        process = self.start()
        out, errors = process.communicate(''.join(json.dumps({'jsonrpc': '2.0', **r}) + '\n' for r in [
            {'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-06-18'}}, {'method': 'notifications/initialized'},
            {'id': 2, 'method': 'tools/list'}, {'id': 3, 'method': 'tools/call', 'params': {'name': 'other'}}, {'id': 4, 'method': 'ping'}]) + 'no json\n[1]\n', timeout=20)
        replies = {r['id']: r for r in map(json.loads, out.splitlines())}
        self.assertEqual(([t['name'] for t in replies[2]['result']['tools']], replies[3]['error']['code'], replies[4]['result'], errors), (['ask', 'read', 'use_chat'], -32601, {}, ''))
        self.assertIn('thinking:', replies[1]['result']['instructions'])

    def test_both_agents_get_the_tool_for_their_folder(self):
        config, allowed = chatgpt_tool.claude_args(FOLDER)
        server = json.loads(config.split('=', 1)[1])['mcpServers'][chatgpt_tool.SERVER]
        self.assertEqual((server['command'], server['args'][-1], allowed), (sys.executable, FOLDER, '--allowedTools=mcp__library_chatgpt__ask,mcp__library_chatgpt__read,mcp__library_chatgpt__use_chat'))
        flag, value = chatgpt_tool.codex_args(FOLDER)
        server = tomllib.loads(value)['mcp_servers'][chatgpt_tool.SERVER]
        self.assertEqual((flag, server['command'], server['args'][-2:], server['default_tools_approval_mode']), ('-c', sys.executable, [FOLDER, 'codex'], 'approve'))
        self.assertGreater(server['tool_timeout_sec'], 3600)

    def test_only_chats_on_this_mac_get_it(self):
        import host_connector
        import pools

        def argv(provider, transport, host):
            owner = SimpleNamespace(store=SimpleNamespace(root=broker.Path('/none')))
            with patch.object(host_connector, 'build_cli_launch', return_value={'argv': ['cli'], 'transport': transport, 'env': {}}), \
                    patch.object(pools, 'route', side_effect=lambda launch, *a, **k: launch):
                return ' '.join(broker.Broker._launch(owner, {'provider': provider, 'cwd': '/work', 'host_id': host})['argv'])
        self.assertTrue(all(chatgpt_tool.SERVER in argv(p, 'local', 'mac') for p in ('claude', 'codex')))
        self.assertFalse(any(chatgpt_tool.SERVER in argv(p, 'ssh', 'cluster') for p in ('claude', 'codex')))

    def test_a_chat_says_what_it_does(self):
        self.assertEqual(steps.label(chatgpt_tool.ASK, {'message': 'private'}), ('Asked ChatGPT', 'Asking ChatGPT'))


if __name__ == '__main__':
    unittest.main()
