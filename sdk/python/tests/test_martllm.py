# Run: python -m unittest discover -s tests   (the live test runs only when MARTLLM_API_KEY is set)
import json
import os
import unittest
from unittest import mock

import martllm


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def read(self):
        return json.dumps(self.payload).encode()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class TestClient(unittest.TestCase):
    def test_no_key_is_an_error(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(ValueError):
                martllm.MartLLM()

    def test_old_env_name_still_works(self):
        with mock.patch.dict(os.environ, {"UBERLLM_API_KEY": "old"}, clear=True):
            self.assertEqual(martllm.MartLLM().api_key, "old")
        with mock.patch.dict(os.environ, {"UBERLLM_API_KEY": "old", "MARTLLM_API_KEY": "new"}, clear=True):
            self.assertEqual(martllm.MartLLM().api_key, "new")

    def test_chat_posts_to_the_base_url_with_the_key(self):
        seen = {}

        def fake_urlopen(req, timeout):
            seen["url"], seen["auth"], seen["body"] = req.full_url, req.get_header("Authorization"), json.loads(req.data)
            return FakeResponse({"choices": [{"message": {"content": "hi"}}]})

        with mock.patch("urllib.request.urlopen", fake_urlopen):
            out = martllm.MartLLM(api_key="k").chat("m/x", "hello", max_tokens=4)
        self.assertEqual(out, "hi")
        self.assertEqual(seen["url"], "https://api.martllm.com/v1/chat/completions")
        self.assertEqual(seen["auth"], "Bearer k")
        self.assertEqual(seen["body"], {"model": "m/x", "messages": [{"role": "user", "content": "hello"}], "max_tokens": 4})

    def test_old_names_are_the_same_client(self):
        self.assertIs(martllm.UberLLM, martllm.MartLLM)
        self.assertEqual(martllm.BASE_URL, "https://api.martllm.com/v1")

    @unittest.skipUnless(os.environ.get("MARTLLM_API_KEY"), "MARTLLM_API_KEY not set")
    def test_live_chat(self):
        client = martllm.MartLLM()
        self.assertTrue(client.chat("google/gemma-3-4b-it", "Reply with the word: ok", max_tokens=8).strip())
        with self.assertRaises(martllm.MartLLMError) as e:
            client.chat("no-such-maker/no-such-model", "hi", max_tokens=1)
        self.assertGreaterEqual(e.exception.status, 400)


if __name__ == "__main__":
    unittest.main()
