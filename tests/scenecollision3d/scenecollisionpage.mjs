//==============================================================================
// 저장소를 내주는 서버와 헤드리스 크롬에서 함수 하나 돌리기. (씬의 충돌 시험과 견주기 도구가 같이 쓴다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const repositoryPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CONTENT_TYPE_TABLE = { ".js": "text/javascript", ".json": "application/json", ".html": "text/html" };

/**
 * @param { Function } callback - 페이지에서 돌릴 함수. (바깥 값을 쓰지 못한다)
 * @param { any } argument - 함수에 줄 값.
 * @returns { Promise<any> } 함수가 돌려준 값.
 */
export async function runCollisionPage(callback, argument = null) {
	const puppeteer = require("puppeteer-core");
	const server = http.createServer((request, response) => {
		const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
		const filePath = path.join(repositoryPath, requestPath);
		if (requestPath === "/") {
			response.writeHead(200, { "Content-Type": "text/html" });
			response.end("<!doctype html><title>collision</title>");
			return;
		}
		if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
			response.writeHead(404);
			response.end();
			return;
		}
		response.writeHead(200, { "Content-Type": CONTENT_TYPE_TABLE[path.extname(filePath)] ?? "application/octet-stream" });
		fs.createReadStream(filePath).pipe(response);
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const browser = await launchBrowser(puppeteer, { executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--mute-audio", "--hide-scrollbars"], protocolTimeout: 300000 });
	try {
		const page = await browser.newPage();
		await gotoPage(page, `http://127.0.0.1:${server.address().port}/`);
		return await page.evaluate(callback, argument);
	}
	finally {
		await browser.close();
		server.close();
	}
}
