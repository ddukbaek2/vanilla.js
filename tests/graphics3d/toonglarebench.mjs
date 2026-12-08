//==============================================================================
// 툰 후처리 글레어 비용 재기. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonglarebench.mjs [너비 높이] [그림을 남길 폴더])
// - 헤드리스 크롬(창을 띄우지 않는다, GPU 켬)에서 빛나는 공 여럿의 툰 장면을 ToonPostProcess 로 그리고, 설정마다 30 프레임 x 5 번을 그려 프레임당 시간의 가운데 값을 찍는다.
//   덩이 앞뒤에 1 화소 readPixels 로 GPU 를 기다린 벽시계 시간이다. 글레어를 끈 것과의 차가 글레어 몫이다.
//   EXT_disjoint_timer_query_webgl2 가 있으면 프레임마다 묻은 GPU 시간(20 프레임의 가운데 값)도 찍는다.
// - 그림을 남길 폴더를 주면 설정마다 PNG 를 남긴다. (화면에 띄우지 않는다)
//==============================================================================
const System = globalThis;
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const width = System.Number(process.argv[2] || 1920);
const height = System.Number(process.argv[3] || 1080);
const shotPath = process.argv[4] || null;
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>glare bench</title><body><canvas id=\"canvas\" width=\"" + width + "\" height=\"" + height + "\"></canvas></body>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new System.Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const executablePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await puppeteer.launch({ executablePath: executablePath, headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=metal"], ignoreDefaultArgs: ["--disable-gpu"] });
// 잴 설정. ([이름, setGlare 에 줄 값])
const settingList = [
	["off", null],
	["count4pass3", { isEnabled: true }],
	["count4pass2", { isEnabled: true, passCount: 2 }],
	["count6pass3", { isEnabled: true, streakCount: 6 }],
	["count8pass3", { isEnabled: true, streakCount: 8 }],
];
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => console.log("페이지 오류", error.message));
	await page.goto("http://127.0.0.1:" + server.address().port + "/", { waitUntil: "load" });
	const result = await page.evaluate(async (width, height, settingList, isShotTaken) => {
		const { ToonRenderer, ToonPostProcess, MeshBuilder, createBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(6, 0.2, 6), Matrix4.createTranslation(0, -0.6, 0), "#5a6070", { hasOutline: false });
		builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#e0a050", { hasOutline: false });
		for (let index = 0; index < 6; ++index) {
			const angle = index * Math.PI / 3;
			builder.addPart(createSphereGeometry(0.06, 16, 12), Matrix4.createTranslation(Math.cos(angle) * 1.4, 0.4 + 0.2 * (index % 2), Math.sin(angle) * 1.4), "#fff4d0", { hasOutline: false, glow: 8 });
		}
		const mesh = renderer.createMesh(builder.readArrays());
		const camera = new Camera3D();
		camera.setPerspective(0.8, 0.1, 50);
		camera.setAspectRatio(width / height);
		camera.lookAt(Vector3.create(2.2, 1.6, 3.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height);
		postProcess.setExposure(1.2);
		renderer.setHdrOutput(postProcess.getUseFloatColor());
		const drawFrame = () => {
			postProcess.begin([0.02, 0.025, 0.04]);
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(mesh, Matrix4.createRotationY(0.37));
			renderer.endFrame();
			postProcess.end(null, [0, 0, width, height]);
		};
		const timerExtension = webGL2RenderingContext.getExtension("EXT_disjoint_timer_query_webgl2");
		const onePixel = new Uint8Array(4);
		// GPU 시간. (프레임마다 TIME_ELAPSED 묻기, 결과는 페이지가 한 번 쉬어야 나온다, 끊김(GPU_DISJOINT)이 난 것은 버림, 가운데 값)
		const measureGpuMilliseconds = async () => {
			if (timerExtension === null) {
				return null;
			}
			const queryList = [];
			for (let frame = 0; frame < 20; ++frame) {
				const query = webGL2RenderingContext.createQuery();
				webGL2RenderingContext.beginQuery(timerExtension.TIME_ELAPSED_EXT, query);
				drawFrame();
				webGL2RenderingContext.endQuery(timerExtension.TIME_ELAPSED_EXT);
				queryList.push(query);
				await new Promise((resolve) => setTimeout(resolve, 0));
			}
			const millisecondList = [];
			for (const query of queryList) {
				let waitCount = 0;
				while (!webGL2RenderingContext.getQueryParameter(query, webGL2RenderingContext.QUERY_RESULT_AVAILABLE) && waitCount < 400) {
					await new Promise((resolve) => setTimeout(resolve, 5));
					waitCount++;
				}
				const isDisjoint = webGL2RenderingContext.getParameter(timerExtension.GPU_DISJOINT_EXT);
				if (!isDisjoint && webGL2RenderingContext.getQueryParameter(query, webGL2RenderingContext.QUERY_RESULT_AVAILABLE)) {
					millisecondList.push(webGL2RenderingContext.getQueryParameter(query, webGL2RenderingContext.QUERY_RESULT) / 1000000);
				}
				webGL2RenderingContext.deleteQuery(query);
			}
			millisecondList.sort((first, second) => first - second);
			return millisecondList.length > 0 ? Number(millisecondList[millisecondList.length >> 1].toFixed(3)) : null;
		};
		const output = { hasTimer: timerExtension !== null, settingList: [] };
		for (const [name, settings] of settingList) {
			postProcess.setGlare(settings);
			drawFrame();
			drawFrame();
			const timeList = [];
			for (let round = 0; round < 5; ++round) {
				webGL2RenderingContext.readPixels(0, 0, 1, 1, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, onePixel);
				const start = performance.now();
				for (let frame = 0; frame < 30; ++frame) {
					drawFrame();
				}
				webGL2RenderingContext.readPixels(0, 0, 1, 1, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, onePixel);
				timeList.push((performance.now() - start) / 30);
			}
			timeList.sort((first, second) => first - second);
			const gpuMilliseconds = await measureGpuMilliseconds();
			drawFrame();
			output.settingList.push({ name: name, millisecondsPerFrame: Number(timeList[2].toFixed(3)), gpuMilliseconds: gpuMilliseconds, timeList: timeList.map((time) => Number(time.toFixed(3))), shot: isShotTaken ? canvas.toDataURL("image/png") : null, error: webGL2RenderingContext.getError() });
		}
		postProcess.destroy();
		return output;
	}, width, height, settingList, shotPath !== null);
	await page.close();
	console.log("크기 " + width + " x " + height + ", GPU 시간 재기 " + (result.hasTimer ? "있음" : "없음 (벽시계)"));
	const offTime = result.settingList[0].millisecondsPerFrame;
	const offGpuTime = result.settingList[0].gpuMilliseconds;
	for (const setting of result.settingList) {
		const gpuText = setting.gpuMilliseconds === null ? "" : ", GPU " + setting.gpuMilliseconds.toFixed(3) + " ms (끈 것과 차 " + (setting.gpuMilliseconds - offGpuTime).toFixed(3) + ")";
		console.log(setting.name.padEnd(12) + " 벽시계 " + setting.millisecondsPerFrame.toFixed(3) + " ms (끈 것과 차 " + (setting.millisecondsPerFrame - offTime).toFixed(3) + ", 다섯 번 " + setting.timeList.join(" ") + ")" + gpuText + ", GL 오류 " + setting.error);
		if (shotPath !== null) {
			fs.mkdirSync(shotPath, { recursive: true });
			fs.writeFileSync(path.join(shotPath, "glare_" + setting.name + ".png"), System.Buffer.from(setting.shot.split(",")[1], "base64"));
		}
	}
}
finally {
	await browser.close();
	server.close();
}
