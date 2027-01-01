---
title: "KellerAI/pudding: A language for writing down what a software design must guarantee, checked with a solver. Research preview."
targeturl: https://github.com/KellerAI/pudding
response_type: bookmark
dt_published: "2027-01-01 18:37 -05:00"
dt_updated: "2027-01-01 18:37 -05:00"
tags: ["z3","ai","agents","code","programming"]
---

> Pudding is a language for describing how a system is supposed to behave, and a tool that checks whether a design lives up to that description. You write down the parts of the system, who is allowed to do what, what each operation promises, and the properties that must always hold. The tool then tries to prove each property for every behaviour the design allows. When a property fails, it shows you a concrete sequence of events that breaks it.