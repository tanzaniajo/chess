# Working on this project

- After any change to the review page (`analysis.html`, `analysis.css`, `analysis.js`, `review.js`, `engine.js` or `vendor/`), run `node build-single-file.js`, commit the rebuilt `analysis-single-file.html` with the change, and send that file to the user. They want everything merged into one file every time.
- Edit the separate files, never `analysis-single-file.html` itself, because the build overwrites it.
