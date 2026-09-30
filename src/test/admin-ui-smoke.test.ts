import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";

test("admin module initializes its controls in a browser-like DOM",async()=>{
  const browser=new Window({url:"http://localhost/admin"});
  browser.document.body.innerHTML='<div id="app"></div>';
  class FakeEventSource {
    constructor(readonly url:string) {}
    addEventListener():void {}
    close():void {}
  }
  const installed:Record<string,unknown>={
    window:browser,document:browser.document,navigator:browser.navigator,localStorage:browser.localStorage,
    EventSource:FakeEventSource,matchMedia:browser.matchMedia.bind(browser),
  };
  const previous=new Map<string,PropertyDescriptor|undefined>();
  for (const [key,value] of Object.entries(installed)) {
    previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  }
  Object.defineProperty(browser,"EventSource",{configurable:true,writable:true,value:FakeEventSource});
  try {
    await import(`../client/admin.js?smoke=${Date.now()}`);
    assert.equal(browser.document.querySelector("h1")?.textContent,"Správa průzkumné hry");
    assert.equal((browser.document.querySelector("[data-action=start]") as unknown as HTMLButtonElement|null)?.textContent,"Spustit hru");
    assert.ok(browser.document.querySelector("#saved-match"));
    assert.ok(browser.document.querySelector("#map-workshop"));
    assert.ok(browser.document.querySelector("#economy-controls"));
  } finally {
    browser.close();
    for (const [key,descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor); else delete (globalThis as Record<string,unknown>)[key];
    }
  }
});
