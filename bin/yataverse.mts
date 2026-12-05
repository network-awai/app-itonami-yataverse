#!/usr/bin/env node
import { main } from '../src/cli.mts';
main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
