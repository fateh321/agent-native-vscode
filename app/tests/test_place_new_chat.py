import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import automation
import broker
import stream
import workspace_groups


class PlaceNewChatTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data = Path(self.temp.name)
        (self.data / 'chats').mkdir()
        self.write('config', {'enable_model_labeling': False})

    def write(self, name, value):
        (self.data / f'{name}.json').write_text(value if isinstance(value, str) else json.dumps(value))

    def projects(self):
        return json.loads((self.data / 'projects.json').read_text())

    def place(self, key='new'):
        return workspace_groups.place(key, self.data)

    def test_matches_what_a_refresh_does(self):
        index = {'old': {'cwd': '/work/alpha', 'node': 'mac'}, 'new': {'cwd': '/work/alpha', 'node': 'mac'},
                 'other': {'cwd': '/work/beta', 'node': 'mac'}, 'mapped': {'cwd': '/r/paper/code', 'node': 'sc'}}
        start = workspace_groups.seed_projects({'old': index['old']}, {'projects': [
            {'id': 'paper', 'name': 'Paper', 'workspace_mappings': [{'host': 'sc', 'path': '/r/paper'}]}], 'assignments': {}})
        self.write('index', index)
        self.write('projects', start)
        self.assertTrue(self.place())
        self.assertEqual(self.projects()['assignments'], {**start['assignments'], 'new': start['assignments']['old']})
        self.assertEqual(self.projects()['projects'], start['projects'], 'no second project for the same folder')
        for key in ('other', 'mapped'):
            self.assertTrue(self.place(key))
        self.assertEqual(self.projects(), workspace_groups.seed_projects(index, start))
        self.assertFalse(self.place(), 'a second save changes nothing')

    def test_choices_made_by_hand_stay(self):
        self.write('index', {'moved': {'cwd': '/work/alpha'}, 'removed': {'cwd': '/work/alpha'}, 'child': {'cwd': '/work/alpha', 'is_child': True}})
        chosen = {'projects': [{'id': 'mine', 'name': 'Mine'}], 'assignments': {'moved': 'mine'}, 'manual_assignments': ['moved', 'removed'], 'extra': 1}
        self.write('projects', chosen)
        for key in ('moved', 'removed', 'child', 'unknown'):
            self.assertFalse(self.place(key), key)
        self.assertEqual(self.projects(), chosen)
        self.assertFalse((self.data / 'project-snapshots').exists())

    def test_no_folder_or_a_temporary_one_gives_no_project(self):
        self.write('index', {'new': {'cwd': '/'}, 'scratch': {'cwd': '/private/tmp/x'}})
        self.assertFalse(self.place())
        self.assertFalse(self.place('scratch'))
        self.assertFalse((self.data / 'projects.json').exists())

    def test_automation_runs_go_to_their_own_project(self):
        self.write('index', {'new': {'cwd': '/work/alpha', 'first_prompt': 'NIGHTLY job'}})
        with patch.object(automation, 'prefixes', return_value=[('NIGHTLY', 'nightly')]):
            self.assertTrue(self.place())
        self.assertEqual(self.projects()['assignments'], {'new': automation.AUTOMATION_PROJECT['id']})
        self.assertEqual(self.projects().get('workspace_seeds', {}), {})

    def test_a_model_that_groups_chats_still_gets_them(self):
        self.write('index', {'new': {'cwd': '/work/alpha'}})
        for config in ({}, {'enable_model_labeling': True}):
            self.write('config', config)
            self.assertFalse(self.place())
        self.assertFalse((self.data / 'projects.json').exists())

    def save_run(self, host='mac'):
        run = {'id': 'r1', 'key': 'codex-s1', 'provider': 'codex', 'host_id': host, 'cwd': '/work/alpha', 'message': 'yo', 'text': 'Hey', 'created_at': '2026-12-01T10:00:00Z'}
        with patch.object(stream, 'INDEX', str(self.data / 'index.json')), patch.object(stream, 'CHATS', str(self.data / 'chats')), \
                patch.object(stream, '_codex_rollout', return_value=''):
            broker.Broker._persist(None, run, {'env': {}}, SimpleNamespace(sid='s1'))

    def test_a_first_reply_puts_the_chat_in_its_project(self):
        self.write('index', {})
        self.save_run()
        projects = self.projects()
        self.assertEqual([p['workspace'] for p in projects['projects']], ['/work/alpha'])
        self.assertEqual(projects['assignments'], {'codex-s1': projects['projects'][0]['id']})
        self.assertEqual(projects['projects'][0]['workspace_host'], 'mac')

    def test_a_remote_chat_waits_for_its_transcript(self):
        self.write('index', {})
        self.save_run('cluster')
        self.assertIn('codex-s1', json.loads((self.data / 'index.json').read_text()))
        self.assertFalse((self.data / 'projects.json').exists())

    def test_an_unreadable_project_list_is_left_alone_and_the_chat_is_saved(self):
        self.write('index', {})
        self.write('projects', '{"projects": [')
        with patch('builtins.print') as said:
            self.save_run()
        self.assertIn('not placed', said.call_args.args[0])
        self.assertEqual((self.data / 'projects.json').read_text(), '{"projects": [')
        self.assertIn('codex-s1', json.loads((self.data / 'index.json').read_text()))


if __name__ == '__main__':
    unittest.main()
