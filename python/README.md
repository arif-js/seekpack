# seekpack for Python

A small client for [seekpack](https://github.com/arif-js/seekpack), with no dependencies. It talks to `seekpack serve`, or starts one for you if Node 22.19+ is installed.

```python
from seekpack import Seekpack

with Seekpack.spawn() as sp:
    pack = sp.search("how does postgres autovacuum decide when to run", budget_tokens=1500)
    print(pack["passages"][0]["text"])
    print(sp.search_markdown("rust borrow checker two phase borrows", sources=["code", "qa"]))
```

Connect to a server you already run:

```python
sp = Seekpack("http://127.0.0.1:8790", token="optional bearer token")
report = sp.research("compare SQLite and DuckDB for analytics", depth="deep")
```

Methods: `search`, `fetch`, `expand`, `research`, `crawl`, `verify`, `extract` (fields from pages, each with its quote), `watch`, `index` (refreshes the folders in the server config), `status`. Each returns the JSON result; `search_markdown` returns the evidence pack as markdown ready for a prompt.
