# Third-party notices

The source archive includes dependency declarations and a lockfile, not installed packages. The following inventory describes the locked versions. Keep this file with redistributed browser builds, including standalone HTML files. Review any additional dependencies before distributing a modified build.

## Browser runtime

React 19.3.1, React DOM 19.3.1 and Scheduler 0.28.0 share the following license from the [React project](https://github.com/facebook/react):

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Development and test dependencies

| Packages | Declared license |
| --- | --- |
| esbuild and optional `@esbuild/*` platform packages 0.28.2, Prettier 3.10.3 | MIT |
| `@types/node` 24.19.5, `@types/react` 19.3.4, `@types/react-dom` 19.3.0, csstype 3.2.4, undici-types 7.24.6 | MIT |
| TypeScript 5.9.3, Playwright and playwright-core 1.63.0 | Apache-2.0 |

The optional installer obtains tools and images separately, including Lima, Debian, Docker and Node.js. They retain their own licenses and notices. This distribution does not include those downloads, Chrome, Xcode, signing assets or hosted services. Consult the upstream terms before redistributing tools or VM images.
