from typing import Any

from haystack import component, default_to_dict
from haystack.components.generators.chat import OpenAIChatGenerator
from haystack.dataclasses import StreamingCallbackT
from haystack.tools import Tool, Toolset, serialize_tools_or_toolset
from haystack.utils import Secret, serialize_callable

API_BASE_URL = "https://api.martllm.com/v1"


@component
class MartLLMChatGenerator(OpenAIChatGenerator):
    """
    A chat generator for MartLLM.

    MartLLM is a marketplace where third-party providers serve models behind one
    OpenAI-compatible API. It is not the first-party API of any model maker. Model ids are
    provider-prefixed (for example `openai/gpt-4.1-mini`); the full list is at
    `GET https://api.martllm.com/v1/models`.

    This class extends Haystack's `OpenAIChatGenerator`: it sets `api_base_url` to the MartLLM
    endpoint and reads the key from `MARTLLM_API_KEY`.
    """

    def __init__(
        self,
        *,
        api_key: Secret = Secret.from_env_var("MARTLLM_API_KEY"),
        model: str = "openai/gpt-4.1-mini",
        streaming_callback: StreamingCallbackT | None = None,
        generation_kwargs: dict[str, Any] | None = None,
        timeout: int | None = None,
        max_retries: int | None = None,
        tools: list[Tool | Toolset] | Toolset | None = None,
        tools_strict: bool = False,
        http_client_kwargs: dict[str, Any] | None = None,
    ) -> None:
        """
        Creates a `MartLLMChatGenerator` instance.

        :param api_key: The MartLLM API key.
        :param model: The model id, as listed by `GET https://api.martllm.com/v1/models`.
        :param streaming_callback: An optional callable invoked with each chunk of a streaming response.
        :param generation_kwargs: Optional keyword arguments passed to the chat completions call.
        :param timeout: The maximum time in seconds to wait for a response from the API.
        :param max_retries: The maximum number of times to retry a failed API request.
        :param tools: An optional list of tools the model can use.
        :param tools_strict: Whether to send tool schemas as strict. A model can be served by different
            providers and not all of them accept strict schemas, so this is off by default.
        :param http_client_kwargs: Optional keyword arguments passed to the HTTP client.
        """
        # the @component decorator recreates the class, so the zero-argument form of super() cannot be used
        super(MartLLMChatGenerator, self).__init__(  # noqa: UP008
            api_key=api_key,
            model=model,
            api_base_url=API_BASE_URL,
            streaming_callback=streaming_callback,
            generation_kwargs=generation_kwargs,
            timeout=timeout,
            max_retries=max_retries,
            tools=tools,
            tools_strict=tools_strict,
            http_client_kwargs=http_client_kwargs,
        )

    def to_dict(self) -> dict[str, Any]:
        """
        Serialize this component to a dictionary.

        Only the `__init__` parameters are serialized, so the result round-trips through `from_dict`
        whatever the superclass adds later.

        :returns: The serialized component as a dictionary.
        """
        callback_name = serialize_callable(self.streaming_callback) if self.streaming_callback else None
        return default_to_dict(
            self,
            api_key=self.api_key.to_dict(),
            model=self.model,
            streaming_callback=callback_name,
            generation_kwargs=self.generation_kwargs,
            timeout=self.timeout,
            max_retries=self.max_retries,
            tools=serialize_tools_or_toolset(self.tools),
            tools_strict=self.tools_strict,
            http_client_kwargs=self.http_client_kwargs,
        )
