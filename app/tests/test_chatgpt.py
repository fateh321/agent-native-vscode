import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import chatgpt

URL = 'https://chatgpt.com/c/4f6a79a0-2255-4d6a-b62a-8c87c5b4252b'


class ChatGPTServiceTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.project = self.root / 'my perps'
        self.project.mkdir()
        self.clock = 1000.0
        for target, value in ((chatgpt, {'DATA': str(self.root / 'data'), 'CHATS': str(self.root / 'data/chatgpt.json'),
                                         'UPLOADS': str(self.root / 'data/uploads'), '_jobs': {}, '_windows': {}, '_owner': {}}),
                              (chatgpt.time, {'monotonic': lambda: self.clock})):
            patcher = patch.multiple(target, **value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def ask(self, message='What if funding is 0?', folder=None, **more):
        value = chatgpt.ask({'folder': str(folder or self.project), 'message': message, **more})
        return value['id'] if isinstance(value, dict) else value[0]['error']

    def work(self, window='w1'):
        return chatgpt.work({'window': window, 'wait': '0'})['job']

    def state(self, job):
        return chatgpt.result({'id': job, 'wait': '0'})

    def report(self, job, window='w1', **fields):
        return chatgpt.report({'id': job, 'window': window, **fields})

    def answer(self, job, text='It drifts: $f=0$.', mark='a1', **fields):
        self.report(job, sent=True, stage='thinking', url=URL)
        return self.report(job, sent=True, done=True, answer=text, answer_id=mark, level='6.2 Extra High', url=URL, **fields)

    def saved(self, folder=None):
        return [path.read_text() for path in sorted(((folder or self.project) / 'chatgpt').glob('*.md'))]

    def test_a_question_goes_to_the_window_and_the_answer_comes_back_and_is_saved(self):
        job = self.ask()
        taken = self.work()
        self.assertEqual((taken['message'], taken['files'], taken['url'], taken['kind']), ('What if funding is 0?', [], '', 'ask'))
        self.assertIsNone(self.work('w2'), 'one window only')
        self.report(job, stage='login')
        self.assertEqual((self.state(job)['state'], self.state(job)['stage']), ('running', 'login'))
        self.answer(job, 'Line one\n\n$$x^2$$')
        state = self.state(job)
        self.assertEqual((state['state'], state['answer'], state['level'], state['save_error']), ('done', 'Line one\n\n$$x^2$$', '6.2 Extra High', None))
        text, = self.saved()
        self.assertEqual(Path(state['file']).parent, self.project / 'chatgpt')
        self.assertTrue((self.project / 'chatgpt/.gitignore').read_text().endswith('\n*\n'))
        self.assertIn('what-if-funding-is-0', state['file'])
        self.assertRegex(text, r'(?s)## Asked · .*What if funding is 0\?.*## ChatGPT \(6\.2 Extra High\) · .*Line one\n\n\$\$x\^2\$\$\n$')

    def test_a_project_keeps_its_chat_and_file_until_a_new_chat_is_asked_for(self):
        self.answer((self.ask(), self.work())[0])
        second = self.ask('And then?')
        self.assertEqual(self.work()['url'], URL)
        self.answer(second, 'More', 'a2')
        self.assertEqual(len(self.saved()), 1)
        third = self.ask('Something else', new_chat=True)
        self.assertEqual(self.work()['url'], '')
        self.report(third, sent=True, url='https://chatgpt.com/c/WEB:123')
        self.assertEqual(chatgpt._load()[str(self.project)]['url'], '', 'the old chat is not taken for the new one')
        self.answer(third, 'New', 'a3')
        self.assertEqual((len(self.saved()), chatgpt._load()[str(self.project)]['url']), (2, URL))

    def test_questions_of_one_project_wait_for_each_other(self):
        other = self.root / 'other'
        other.mkdir()
        first, second, elsewhere = self.ask('one'), self.ask('two'), self.ask('three', other)
        self.assertEqual([self.work()['id'], self.work()['id'], self.work()], [first, elsewhere, None])
        for _ in range(8):  # A long answer: the second is not given up while it waits its turn.
            self.clock += 5
            self.report(first), self.report(elsewhere)
            self.assertEqual([self.state(job)['state'] for job in (first, second, elsewhere)], ['running', 'waiting', 'running'])
        self.answer(first)
        self.assertEqual(self.work()['id'], second)

    def test_read_waits_for_the_answer_and_saves_it_once(self):
        self.assertIn('no ChatGPT chat yet', self.ask('', kind='read'))
        job = self.ask()
        self.work()
        self.report(job, sent=True, url=URL)
        self.report(job, error='The tab was closed')
        self.assertEqual((self.state(job)['state'], self.state(job)['sent']), ('failed', True))
        for mark, count, asked in (('a1', 1, 0), ('a1', 1, 0), ('a2', 2, 1)):
            again = self.ask('', kind='read')
            self.assertEqual(self.work()['kind'], 'read')
            self.report(again, done=True, answer='Text ' + mark, answer_id=mark, question='Typed by the user')
            text, = self.saved()
            self.assertEqual((self.state(again)['answer'], text.count('## ChatGPT'), text.count('## Asked in ChatGPT')), ('Text ' + mark, count, asked))
            self.assertTrue(self.state(again)['file'])
            self.assertEqual(self.state(again)['question'], 'Typed by the user')

    def test_what_no_window_finishes_is_given_up_with_the_truth(self):
        job = self.ask()
        self.clock += chatgpt.PICKUP + 1
        self.assertIn('Nothing was sent', self.state(job)['error'])
        self.assertIsNone(self.work(), 'it is not sent later')
        for stage, sent, words in (('opening', False, 'Nothing was sent'), ('sending', False, 'may have been sent'), ('thinking', True, 'do not send it again')):
            job = self.ask()
            self.work()
            self.report(job, stage=stage, **({'sent': True} if sent else {}))
            self.clock += chatgpt.SILENT - 1
            self.assertEqual(self.state(job)['state'], 'running')
            self.clock += 2
            self.assertIn(words, self.state(job)['error'])
            self.assertTrue(self.report(job, done=True, answer='late').get('gone'))
        self.assertEqual(chatgpt.result({'id': 'unknown'})[1], 404)

    def test_a_question_can_be_stopped_until_it_is_sent(self):
        waiting = self.ask()
        chatgpt.cancel({'id': waiting})
        self.assertIsNone(self.work())
        taken = self.ask()
        self.work()
        chatgpt.cancel({'id': taken})
        self.assertTrue(self.report(taken, stage='opening')['cancelled'])
        self.report(taken, error='Stopped.')
        sent = self.ask()
        self.work()
        self.report(sent, sent=True)
        chatgpt.cancel({'id': sent})
        self.assertFalse(self.report(sent, stage='writing')['cancelled'], 'its answer is still saved')

    def test_a_question_nobody_waits_for_is_not_sent(self):
        # The agent was killed: it could not say goodbye.
        waiting = self.ask()
        self.clock += chatgpt.LEFT + 1
        self.assertIsNone(self.work())
        taken = self.ask()
        self.work()
        self.report(taken, stage='login')
        self.clock += chatgpt.LEFT + 1
        self.assertTrue(self.report(taken, stage='sending')['cancelled'])
        self.assertNotIn('open', chatgpt._load().get(str(self.project)) or {})
        self.assertEqual(self.state(waiting)['error'], 'Stopped before it was sent.')

    def test_a_window_that_was_just_closed_does_not_keep_the_question(self):
        job = self.ask()
        self.assertEqual(self.work('closed')['id'], job)
        self.clock += chatgpt.BEGIN + 1
        self.state(job)
        self.assertEqual(self.work('open')['id'], job)
        self.assertTrue(self.report(job, 'closed', stage='opening')['gone'])
        self.report(job, 'open', stage='opening')
        self.clock += chatgpt.BEGIN + 1
        self.assertEqual(self.state(job)['state'], 'running')

    def test_a_restart_of_the_service_forgets_nothing_that_may_be_out(self):
        for stage, sent in (('sending', False), ('thinking', True)):
            job = self.ask('Question ' + stage)
            self.work()
            self.report(job, stage='sending')
            if sent:
                self.report(job, stage=stage, sent=True, url=URL)
            chatgpt._jobs.clear()
            self.assertEqual((self.state(job)['state'], self.state(job)['sent']), ('running', sent))
            chatgpt._jobs.clear()
            self.answer(job, 'After the restart', 'mark ' + stage)
            self.assertEqual(self.state(job)['answer'], 'After the restart')
            self.assertEqual(''.join(self.saved()).count('Question ' + stage), 1)
        early = self.ask('Not sent yet')
        self.work()
        self.report(early, stage='login')
        chatgpt._jobs.clear()
        self.assertTrue(self.report(early, stage='login')['gone'])
        value, code = self.state(early)
        self.assertEqual((code, 'Nothing was sent' in value['error']), (404, True))

    def test_two_first_questions_share_one_chat(self):
        first, second = self.ask('one'), self.ask('two')
        self.work()
        self.answer(first)
        self.assertEqual(self.work()['url'], URL)
        self.answer(second, mark='a2')
        self.assertEqual(len(self.saved()), 1)

    def test_the_window_with_the_tab_goes_first(self):
        self.answer((self.ask(), self.work())[0])
        self.work('w2'), self.work('w1')
        job = self.ask('again')
        self.assertIsNone(self.work('w2'))
        self.assertEqual(self.work('w1')['id'], job)
        self.answer(job, mark='a2')
        self.clock += chatgpt.POLL + 6
        last = self.ask('after w1 closed')
        self.assertEqual(self.work('w2')['id'], last)

    def test_only_files_of_the_project_are_taken(self):
        (self.project / 'notes.pdf').write_text('x')
        (self.root / 'secret').write_text('x')
        (self.project / 'link').symlink_to(self.root / 'secret')
        (self.root / 'data/uploads/u1').mkdir(parents=True)
        (self.root / 'data/uploads/u1/paper.pdf').write_text('x')
        for name in ('../secret', 'link', str(self.root / 'secret'), '/etc/hosts'):
            self.assertIn('outside this project', self.ask(files=[name]))
        self.assertIn('not found', self.ask(files=['missing.pdf']))
        for name in ('.env', '.env.local', '.git/config', 'keys/server.PEM', 'id_ed25519', 'credentials.json'):
            (self.project / name).parent.mkdir(exist_ok=True)
            (self.project / name).write_text('x')
            self.assertIn('never sent', self.ask(files=[name]))
        for home in (self.project, self.project / 'chatgpt'):
            home.mkdir(exist_ok=True)
            with patch.dict(os.environ, {'HOME': str(home)}):
                self.assertIn('home folder', self.ask(files=['notes.pdf']))
        self.assertIn('at most', self.ask(files=['notes.pdf'] * 11))
        self.assertIn('list of paths', self.ask(files='notes.pdf'))
        job = self.ask(files=['notes.pdf', str(self.root / 'data/uploads/u1/paper.pdf')])
        self.assertEqual([Path(p).name for p in self.work()['files']], ['notes.pdf', 'paper.pdf'])
        self.answer(job)
        self.assertIn('File: notes.pdf\n\nFile: paper.pdf', self.saved()[0])

    def test_a_project_can_continue_in_a_chat_the_user_already_has(self):
        self.answer((self.ask(), self.work())[0])
        mine = 'https://chatgpt.com/g/g-p-abc-perps/c/bbbbbbbb-2222-3333'
        job = self.ask('', kind='use', link=f'  {mine}?model=x#top ')
        self.assertEqual({k: v for k, v in self.work().items() if k in ('kind', 'url', 'message')}, {'kind': 'use', 'url': mine, 'message': ''})
        self.assertEqual(chatgpt._load()[str(self.project)]['url'], URL, 'not before the chat has opened')
        self.report(job, done=True, title='Perps brainstorm', question='What about caps?', url=mine)
        state = self.state(job)
        self.assertEqual((state['state'], state['title'], state['question'], state['before'], state['answer']), ('done', 'Perps brainstorm', 'What about caps?', URL, ''))
        self.assertEqual(len(self.saved()), 1, 'nothing is written yet')
        again = self.ask('', kind='read')
        self.assertEqual(self.work()['url'], mine)
        self.report(again, done=True, answer='Caps bind.', answer_id='b1', question='What about caps?', url=mine)
        new = next(text for text in self.saved() if 'Caps bind.' in text)
        self.assertTrue('## Asked in ChatGPT' in new and 'What about caps?' in new and 'What if funding is 0?' not in new)
        self.assertIn('what-about-caps', self.state(again)['file'])
        after = self.ask('And then?')
        self.assertEqual(self.work()['url'], mine)
        self.answer(after, mark='b2')
        self.assertEqual(len(self.saved()), 2)

    def test_a_link_that_fails_changes_nothing(self):
        self.answer((self.ask(), self.work())[0])
        before = chatgpt._load()
        for link in ('https://chatgpt.com/share/bbbbbbbb-2222', 'https://chatgpt.com/', 'https://evil.com/c/bbbbbbbb-2222', 'https://chatgpt.com.evil.com/c/bbbbbbbb-2222', 'the perps chat', None):
            self.assertRegex(self.ask('', kind='use', link=link), 'shared copy|not the link')
        job = self.ask('', kind='use', link='https://chat.openai.com/c/bbbbbbbb-2222')
        self.assertEqual(self.work()['url'], 'https://chatgpt.com/c/bbbbbbbb-2222')
        self.report(job, error='This ChatGPT chat did not open.')
        self.assertEqual(chatgpt._load(), before)
        same = self.ask('', kind='use', link=URL)
        self.work()
        self.report(same, done=True, title='x', url=URL)
        self.assertEqual((chatgpt._load(), self.state(same)['before']), (before, ''))

    def test_a_switch_that_does_not_happen_sends_nothing_to_the_old_chat(self):
        self.answer((self.ask(), self.work())[0])
        for stop in (False, True):
            switch, question = self.ask('', kind='use', link='https://chatgpt.com/c/bbbbbbbb-2222'), self.ask('For the other chat')
            self.work()
            self.report(switch, stage='opening')
            if stop:
                chatgpt.cancel({'id': switch})
            self.report(switch, **({'done': True, 'title': 'x'} if stop else {'error': 'did not open'}))
            self.assertEqual((self.state(switch)['state'], self.state(question)['state']), ('failed', 'failed'))
            self.assertIn('not sent', self.state(question)['error'])
            self.assertEqual((self.work(), chatgpt._load()[str(self.project)]['url']), (None, URL))

    def test_a_link_is_plain_letters(self):
        for link in ('https://chatgpt.com/c/bbbbbbbb-2222\u3092', 'https://chatgpt.com/g/g-p-\u0424/c/bbbbbbbb-2222'):
            self.assertIn('not the link', self.ask('', kind='use', link=link))
        self.assertEqual(len(self.ask('', kind='use', link='https://chatgpt.com/g/g-p-%D0%A4/c/bbbbbbbb-2222')), 32)

    def test_a_switch_waits_for_a_question_that_was_on_its_way_at_a_restart(self):
        job = self.ask()
        self.work()
        self.report(job, stage='sending')
        self.report(job, stage='thinking', sent=True, url=URL)
        chatgpt._jobs.clear()
        self.ask('', kind='use', link='https://chatgpt.com/c/bbbbbbbb-2222')
        self.assertIsNone(self.work())
        self.answer(job)
        self.assertEqual(self.work()['kind'], 'use')

    def test_a_chat_finds_the_page_of_an_answer_and_of_a_question_on_its_way(self):
        page = lambda head='', folder=None: chatgpt.page({'folder': str(folder or self.project), 'head': head})
        self.assertEqual((page()['url'], page()['asking'], page(folder='/gone')), ('', False, {'ok': True, 'url': ''}))
        job = self.ask()
        self.work()
        self.report(job, stage='sending')
        self.assertFalse(page()['asking'])
        self.report(job, sent=True, stage='thinking')
        self.assertFalse(page()['asking'], 'a new chat has no address yet')
        self.report(job, sent=True, stage='writing', url=URL)
        self.assertEqual((page()['asking'], page()['stage'], page()['url']), (True, 'writing', URL))
        answer = 'Let $f_t$ be  capped.\n\n' + 'word ' * 40 + 'The end.'
        self.report(job, sent=True, done=True, answer=answer, answer_id='a1', url=URL)
        self.assertEqual(page()['asking'], False)
        self.ask('', kind='use', link='https://chatgpt.com/c/bbbbbbbb-2222')
        self.report(self.work()['id'], done=True, title='x', url='https://chatgpt.com/c/bbbbbbbb-2222')
        found = page('Let $f_t$ be capped.\nword word' + ' word' * 40)
        self.assertEqual((found['url'], found['answers'][0]['url']), ('https://chatgpt.com/c/bbbbbbbb-2222', URL), 'an answer keeps its own chat')
        self.assertTrue(found['answers'][0]['tail'].endswith('wordTheend.'))
        self.assertEqual(page('Something else')['answers'], [])
        for text, mark in (('Yes, it holds.', 's1'), ('\U0001f680 Lift-off: ' + 'y' * 90, 's2')):
            job = self.ask('short')
            self.work()
            self.answer(job, text, mark)
        self.assertEqual(page('Yes, it holds.\n\nMy own view: I disagree with it.')['answers'][0]['tail'], 'Yes,itholds.')
        for other in ('Yes', 'Yes, it holds. But not always.', 'Yes, it holds.No'):
            self.assertEqual(page(other)['answers'], [])
        self.assertTrue(page('\U0001f680 Lift-off: ' + 'y' * 90)['answers'])
        for end, mark in (('one', 'e1'), ('two', 'e2')):
            self.ask('again')
            self.answer(self.work()['id'], 'z' * 90 + end, mark)
        self.assertEqual([held['tail'][-3:] for held in page('z' * 90)['answers']], ['two', 'one'])

    def test_what_cannot_be_asked_is_refused(self):
        self.assertIn('no message', self.ask('  '))
        self.assertIn('too long', self.ask('x' * (chatgpt.MAX_MESSAGE + 1)))
        for folder in (self.root / 'gone', 'relative'):
            self.assertIn('no project folder', self.ask(folder=folder))

    def test_a_save_that_fails_keeps_the_answer_and_says_so(self):
        (self.project / 'chatgpt').write_text('a file in the way')
        job = self.ask()
        self.work()
        self.answer(job)
        state = self.state(job)
        self.assertEqual((state['state'], state['answer']), ('done', 'It drifts: $f=0$.'))
        self.assertIn('could not be saved', state['save_error'])

    def test_a_waiting_window_hears_of_a_question_at_once(self):
        with patch.object(chatgpt.time, 'monotonic', __import__('time').perf_counter):
            found = []
            thread = threading.Thread(target=lambda: found.append(chatgpt.work({'window': 'w', 'wait': '5'})['job']))
            thread.start()
            job = self.ask()
            thread.join(3)
            self.assertEqual(found[0]['id'], job)


if __name__ == '__main__':
    unittest.main()
