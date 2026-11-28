from typing import Any

from llama_index.core.base.llms.generic_utils import get_from_param_or_env
from llama_index.core.base.llms.types import LLMMetadata
from llama_index.core.bridge.pydantic import Field
from llama_index.core.constants import (
    DEFAULT_CONTEXT_WINDOW,
    DEFAULT_NUM_OUTPUTS,
    DEFAULT_TEMPERATURE,
)
from llama_index.llms.openai_like import OpenAILike

DEFAULT_API_BASE = "https://api.martllm.com/v1"
DEFAULT_MODEL = "openai/gpt-4.1-mini"


class MartLLM(OpenAILike):
    """
    MartLLM LLM.

    MartLLM is a marketplace where third-party providers serve models behind one
    OpenAI-compatible API. It is not the first-party API of any model maker.
    Model ids are provider-prefixed (for example ``openai/gpt-4.1-mini``); the
    full list is at ``GET https://api.martllm.com/v1/models``.

    Examples:
        `pip install llama-index-llms-martllm`

        ```python
        from llama_index.llms.martllm import MartLLM

        llm = MartLLM(
            api_key="<your-api-key>",  # or set MARTLLM_API_KEY
            model="openai/gpt-4.1-mini",
        )

        response = llm.complete("Hello World!")
        print(str(response))
        ```

    """

    model: str = Field(description="The MartLLM model id. See https://api.martllm.com/v1/models for available models.")
    context_window: int = Field(
        default=DEFAULT_CONTEXT_WINDOW,
        description="The maximum number of context tokens for the model.",
        gt=0,
    )
    is_chat_model: bool = Field(
        default=True,
        description=LLMMetadata.model_fields["is_chat_model"].description,
    )

    def __init__(
        self,
        model: str = DEFAULT_MODEL,
        temperature: float = DEFAULT_TEMPERATURE,
        max_tokens: int = DEFAULT_NUM_OUTPUTS,
        additional_kwargs: dict[str, Any] | None = None,
        max_retries: int = 5,
        api_base: str | None = DEFAULT_API_BASE,
        api_key: str | None = None,
        **kwargs: Any,
    ) -> None:
        additional_kwargs = additional_kwargs or {}

        api_base = get_from_param_or_env("api_base", api_base, "MARTLLM_API_BASE")
        api_key = get_from_param_or_env("api_key", api_key, "MARTLLM_API_KEY")

        super().__init__(
            model=model,
            temperature=temperature,
            max_tokens=max_tokens,
            api_base=api_base,
            api_key=api_key,
            additional_kwargs=additional_kwargs,
            max_retries=max_retries,
            **kwargs,
        )

    @classmethod
    def class_name(cls) -> str:
        return "MartLLM_LLM"
