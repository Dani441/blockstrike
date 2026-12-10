# Headless browser smoke test: menus, practice match render, two-browser lobby + match.
import asyncio, sys, json
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8080'
OUT = '/home/claude/shots'
import os; os.makedirs(OUT, exist_ok=True)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'])
        errs = []
        async def mk(name):
            ctx = await b.new_context(viewport={'width': 1366, 'height': 768})
            await ctx.add_init_script(f"localStorage.setItem('blockstrike.settings.v1', JSON.stringify({{name:'{name}', quality:'medium', showFps:true}}))")
            pg = await ctx.new_page()
            pg.on('console', lambda m: errs.append(f'[{name}] {m.type}: {m.text}') if m.type in ('error','warning') else None)
            pg.on('pageerror', lambda e: errs.append(f'[{name}] PAGEERROR {e}'))
            await pg.goto(URL); await pg.wait_for_timeout(1500)
            return pg
        a = await mk('Danny')
        await a.screenshot(path=f'{OUT}/01-main.png')
        # play menu → swift lobby
        await a.click('[data-go="play"]'); await a.wait_for_timeout(400)
        await a.screenshot(path=f'{OUT}/02-play.png')
        await a.click('[data-mode="swift"]'); await a.wait_for_timeout(1200)
        code = await a.inner_text('.code')
        print('lobby code', code)
        bb = await mk('Friend')
        await bb.fill('.code-input', code); await bb.click('[data-go="join"]'); await bb.wait_for_timeout(1200)
        await bb.click('[data-agent="hawk"]'); await bb.wait_for_timeout(300)
        await a.click('[data-agent="kite"]'); await a.wait_for_timeout(600)
        await a.screenshot(path=f'{OUT}/03-lobby-host.png')
        await bb.screenshot(path=f'{OUT}/04-lobby-friend.png')
        await a.click('[data-start]'); await a.wait_for_timeout(5000)
        await a.screenshot(path=f'{OUT}/05-ingame-host.png')
        await bb.screenshot(path=f'{OUT}/06-ingame-friend.png')
        # open buy menu via key (works without pointer lock)
        await a.keyboard.press('KeyB'); await a.wait_for_timeout(700)
        await a.screenshot(path=f'{OUT}/07-buymenu.png')
        await a.evaluate("() => document.querySelector('[data-item=\"sheriff\"]').click()"); await a.wait_for_timeout(500)
        await a.screenshot(path=f'{OUT}/08-bought.png')
        await a.keyboard.press('KeyB'); await a.wait_for_timeout(300)
        await a.keyboard.down('Tab'); await a.wait_for_timeout(500)
        await a.screenshot(path=f'{OUT}/09-scoreboard.png')
        await a.keyboard.up('Tab')
        state = await a.evaluate("() => { const g = window.__bs.game; return { fps: g.fps, me: g.me && {a: g.me.a, hp: g.me.hp, tm: g.me.tm}, players: g.players.size, phase: g.round?.phase, slots: g.you?.slots, credits: g.you?.credits } }")
        print('host state', json.dumps(state))
        # wait for live phase & let bots fight a bit
        await a.wait_for_timeout(22000)
        await a.screenshot(path=f'{OUT}/10-live.png')
        await bb.screenshot(path=f'{OUT}/11-live-friend.png')
        state = await a.evaluate("() => { const g = window.__bs.game; return { fps: g.fps, phase: g.round?.phase, t: g.round?.t, alive: [...g.players.values()].filter(p=>p.last.a).length, ents: g.ents.length } }")
        print('later', json.dumps(state))
        print('\n'.join(errs[:30]) or 'no console errors')
        await b.close()
asyncio.run(main())
