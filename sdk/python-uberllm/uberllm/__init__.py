"""Old name of the ``martllm`` package (UberLLM is now MartLLM). Use ``import martllm``."""
import warnings

from martllm import *  # noqa: F401,F403
from martllm import __all__, __version__  # noqa: F401

warnings.warn("The 'uberllm' package is now 'martllm': pip install martllm, then import martllm.", DeprecationWarning, stacklevel=2)
