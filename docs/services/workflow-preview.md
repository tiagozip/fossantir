# workflow preview

`PUT /ai-fde/api/preview/email` uses the recipes email renderer. It renders the request's subject and body units to `{content}` HTML, escapes text and allows only HTTP(S) button links. Table and image units are placeholders; no dataset preview or image rendering is performed.
