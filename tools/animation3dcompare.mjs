//==============================================================================
// 3D 뼈대 애니메이션 초안의 두 엔진 견주기. (vanilla.js 와 러스트 vanilla-engine 이 같은 장면에 같은 수를 내는지)
// - 실행: node tools/animation3dcompare.mjs                     장면을 돌려 덤프를 찍는다.
//         node tools/animation3dcompare.mjs --write <파일>       덤프를 파일에 쓴다. (러스트 저장소의 src/experimental/animation3d/comparison.txt)
//         node tools/animation3dcompare.mjs --check <파일>       파일과 견준다. 수가 1e-6 넘게 다르거나 줄이 다르면 첫 다른 줄을 찍고 끝 코드 1.
// - 덤프는 크롬이 쓴다: --write 는 헤드리스 크롬을 띄운다. (puppeteer-core 가 NODE_PATH 에 있어야 한다) node 의 V8 은 크롬과 판이 달라
//   Math.atan2 같은 것의 끝자리가 다를 수 있어서, node 로 도는 --check 는 비트가 아니라 1e-6 안인지 본다. (팔을 다 뻗은 자리에서는 끝자리 차이가 1e-8 까지 커진다) 러스트도 회전 섞기(slerpQuaternion)가 든 줄은 1e-6 안, 들지 않는 줄은 비트까지 견준다.
// - 장면: 정해진 난수로 지은 관절 열넷의 뼈대와 클립 넷. 바탕 층(2 차원 블렌드 트리와 클립, 조건과 종료 시각 전이, 끼어들기), 마스크를 쓴 상체 층, 더하기 층,
//   뿌리 옮김, 사건, 두 뼈 IK, 보기 IK, 한도가 있는 사슬 IK, 공과 캡슐이 있는 스프링 본. 간격이 고르지 않은 240 프레임을 돌리고,
//   프레임마다 사건을, 12 프레임마다 자세와 뿌리 옮김을 f64 비트(16 진수)로 적는다.
//   그 뒤에 glTF 의 세 보간(LINEAR, STEP, CUBICSPLINE)을 코드로 지은 GLB 하나로 돌려, SkinnedModel 의 재생과 AnimationClip3D(더하기 클립과 모프 가중치까지)의 값을 적는다.
// - 러스트 쪽은 src/experimental/animation3d/tests.rs 의 같은 장면이 이 파일과 견준다. (cargo test)
//==============================================================================
import { SkinnedModel, Vector3, Quaternion, AnimationConditionMode } from "../import.js";
import * as Experimental from "../src/experimental/experimental.js";

const System = globalThis;
const E = Experimental;

//==============================================================================
// f64 를 16 진수 비트로.
//==============================================================================
function toBits(value) {
	const dataView = new System.DataView(new System.ArrayBuffer(8));
	dataView.setFloat64(0, value);
	return dataView.getBigUint64(0).toString(16).padStart(16, "0");
}

// 두 엔진이 같은 난수를 내는 나머지 셈.
let seed = 20261223;

//==============================================================================
// 난수 하나. (-1 ~ 1)
//==============================================================================
function createRandom() {
	seed = (seed * 16807) % 2147483647;
	return seed / 2147483647 * 2 - 1;
}

//==============================================================================
// 처음에서 조금 벗어난 돌림 하나.
//==============================================================================
function createRandomRotation(amount) {
	const x = createRandom() * amount;
	const y = createRandom() * amount;
	const z = createRandom() * amount;
	return Quaternion.create(x, y, z, 1).normalize();
}

//==============================================================================
// 난수로 채운 클립 하나.
//==============================================================================
function createRandomClip(skeleton, name, duration, keyCount) {
	const channelList = [];
	for (let jointIndex = 0; jointIndex < skeleton.getJointCount(); ++jointIndex) {
		const times = [];
		const rotationValues = [];
		const translationValues = [];
		const bindOffset = jointIndex * 10;
		for (let keyIndex = 0; keyIndex < keyCount; ++keyIndex) {
			times.push(duration * keyIndex / (keyCount - 1));
			const rotation = createRandomRotation(0.6);
			rotationValues.push(rotation.x, rotation.y, rotation.z, rotation.w);
			for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
				translationValues.push(skeleton.getBindValues()[bindOffset + componentIndex] + createRandom() * (jointIndex === 1 ? 0.8 : 0.02));
			}
		}
		channelList.push({ nodeIndex: jointIndex, path: "rotation", times: times, values: rotationValues });
		channelList.push({ nodeIndex: jointIndex, path: "translation", times: times, values: translationValues });
	}
	return new E.AnimationClip3D(skeleton, name, duration, channelList);
}

//==============================================================================
// 세 보간을 담은 GLB 짓기. (노드 셋: 0 Root, 1 Mover, 2 모프 타깃 둘인 Face, 클립 Linear, Step, Cubic 은 같은 키 시각과 같은 키 값)
// - 키 시각은 0.25, 0.75, 2 다. (첫 키가 0 이 아니고 간격이 다르다)
// - Cubic 의 출력은 키마다 들어오는 접선, 값, 나가는 접선이고, 쓰지 않는 첫 키의 들어오는 접선과 끝 키의 나가는 접선에는 9 를 넣는다.
//==============================================================================
export function createInterpolationGlb() {
	const times = [0.25, 0.75, 2];
	const curveList = [
		{ node: 1, path: "translation", type: "VEC3", values: [[0, 1, 0], [1, 2, -1], [4, -2, 3]], inTangents: [[9, 9, 9], [-1, 4, 0.5], [0.5, 1, -2]], outTangents: [[2, 0, 1], [3, -2, 0], [9, 9, 9]] },
		{ node: 1, path: "rotation", type: "VEC4", values: [[0, 0, 0, 1], [0, 0, 0.6, 0.8], [0, 0.8, 0, -0.6]], inTangents: [[9, 9, 9, 9], [0.5, 0, 1, -1], [0, 0.25, -0.5, 1]], outTangents: [[0, 1, 0.5, 0], [-0.5, 0.75, 0, 0.25], [9, 9, 9, 9]] },
		{ node: 1, path: "scale", type: "VEC3", values: [[1, 1, 1], [2, 0.5, 1], [1, 3, 2]], inTangents: [[9, 9, 9], [1, -1, 0.5], [0, 2, 1]], outTangents: [[1, 0, -0.5], [-2, 1, 0], [9, 9, 9]] },
		{ node: 2, path: "weights", type: "SCALAR", values: [[0, 1], [0.5, 0.25], [1, 0]], inTangents: [[9, 9], [2, -1], [0, 0.5]], outTangents: [[0, -2], [1, 0.75], [9, 9]] },
	];
	const accessorList = [];
	const bufferViewList = [];
	const floatList = [];
	const addAccessor = (values, type, componentCount) => {
		bufferViewList.push({ buffer: 0, byteOffset: floatList.length * 4, byteLength: values.length * 4 });
		accessorList.push({ bufferView: bufferViewList.length - 1, componentType: 5126, count: values.length / componentCount, type: type });
		floatList.push(...values);
		return accessorList.length - 1;
	};
	const positionIndex = addAccessor([0, 0, 0, 1, 0, 0, 0, 1, 0], "VEC3", 3);
	const firstTargetIndex = addAccessor([0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3", 3);
	const secondTargetIndex = addAccessor([0, 1, 0, 0, 1, 0, 0, 1, 0], "VEC3", 3);
	const timeIndex = addAccessor(times, "SCALAR", 1);
	const componentCountTable = { SCALAR: 1, VEC3: 3, VEC4: 4 };
	const animationList = [["Linear", "LINEAR"], ["Step", "STEP"], ["Cubic", "CUBICSPLINE"]].map(([name, interpolation]) => {
		const samplers = [];
		const channels = [];
		for (const curve of curveList) {
			const values = [];
			for (let keyIndex = 0; keyIndex < times.length; ++keyIndex) {
				if (interpolation === "CUBICSPLINE") {
					values.push(...curve.inTangents[keyIndex], ...curve.values[keyIndex], ...curve.outTangents[keyIndex]);
				}
				else {
					values.push(...curve.values[keyIndex]);
				}
			}
			samplers.push({ input: timeIndex, output: addAccessor(values, curve.type, componentCountTable[curve.type]), interpolation: interpolation });
			channels.push({ sampler: samplers.length - 1, target: { node: curve.node, path: curve.path } });
		}
		return { name: name, samplers: samplers, channels: channels };
	});
	const binaryBytes = new System.Uint8Array(new System.Float32Array(floatList).buffer);
	const json = {
		asset: { version: "2.0" },
		scenes: [{ nodes: [0] }],
		nodes: [{ name: "Root", children: [1, 2] }, { name: "Mover", translation: [0, 1, 0] }, { name: "Face", mesh: 0 }],
		meshes: [{ weights: [0.25, 0.5], primitives: [{ attributes: { POSITION: positionIndex }, targets: [{ POSITION: firstTargetIndex }, { POSITION: secondTargetIndex }] }] }],
		skins: [{ joints: [0, 1] }],
		accessors: accessorList,
		bufferViews: bufferViewList,
		buffers: [{ byteLength: binaryBytes.length }],
		animations: animationList,
	};
	let jsonText = JSON.stringify(json);
	while (jsonText.length % 4 !== 0) {
		jsonText += " ";
	}
	const jsonBytes = new TextEncoder().encode(jsonText);
	const glbBytes = new System.Uint8Array(28 + jsonBytes.length + binaryBytes.length);
	const dataView = new System.DataView(glbBytes.buffer);
	dataView.setUint32(0, 0x46546c67, true);
	dataView.setUint32(4, 2, true);
	dataView.setUint32(8, glbBytes.length, true);
	dataView.setUint32(12, jsonBytes.length, true);
	dataView.setUint32(16, 0x4e4f534a, true);
	glbBytes.set(jsonBytes, 20);
	dataView.setUint32(20 + jsonBytes.length, binaryBytes.length, true);
	dataView.setUint32(24 + jsonBytes.length, 0x004e4942, true);
	glbBytes.set(binaryBytes, 28 + jsonBytes.length);
	return { arrayBuffer: glbBytes.buffer, times: times, curveList: curveList };
}

//==============================================================================
// 세 보간의 값을 줄로 적기. (모델의 재생, 정규화 시간으로 푼 클립, 첫 키와의 차이를 담은 더하기 클립)
//==============================================================================
function dumpInterpolations(lineList) {
	const glbChunks = SkinnedModel.readGlbChunks(createInterpolationGlb().arrayBuffer);
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	const skeleton = new E.Skeleton3D(skinnedModel.getNodeList().map((node, nodeIndex) => ({
		name: node.name,
		parentIndex: nodeIndex === 0 ? null : 0,
		translation: Vector3.create(node.baseTranslation[0], node.baseTranslation[1], node.baseTranslation[2]),
		rotation: node.baseRotation,
		scale: Vector3.create(node.baseScale[0], node.baseScale[1], node.baseScale[2]),
	})), [{ jointIndex: 2, weights: [0.25, 0.5] }]);
	const pose = new E.Pose3D(skeleton);
	for (const animationName of ["Linear", "Step", "Cubic"]) {
		const clip = E.AnimationClip3D.createFromModel(skeleton, skinnedModel, animationName);
		clip.setLoop(false);
		const additiveClip = clip.getAdditiveClip();
		skinnedModel.playAnimation(animationName, 0);
		for (let stepIndex = 0; stepIndex <= 32; ++stepIndex) {
			skinnedModel.update(stepIndex === 0 ? 0 : 0.0625);
			const node = skinnedModel.getNodeList()[1];
			const nodeValues = [...node.currentTranslation, node.currentRotation.x, node.currentRotation.y, node.currentRotation.z, node.currentRotation.w, ...node.currentScale];
			if (animationName !== "Linear") {
				// 모델의 LINEAR 회전은 Quaternion.slerp 라 끝자리를 견주지 않는다. (러스트의 그 함수는 운영체제의 삼각 함수를 쓴다)
				lineList.push(`model ${animationName} ${stepIndex} ${nodeValues.map(toBits).join(" ")}`);
			}
			clip.sample(stepIndex / 32, pose);
			lineList.push(`clip ${animationName} ${stepIndex} ${[...pose.getValues().subarray(10, 20), ...pose.getMorphWeights()].map(toBits).join(" ")}`);
			additiveClip.sample(stepIndex / 32, pose);
			lineList.push(`additive ${animationName} ${stepIndex} ${[...pose.getValues().subarray(10, 20), ...pose.getMorphWeights()].map(toBits).join(" ")}`);
		}
	}
}

//==============================================================================
// 장면을 돌려 덤프 글을 돌려준다.
//==============================================================================
export function runScene() {
	seed = 20261223;
	const lineList = [];

	// 0 틀, 1 뿌리, 2 엉덩이, 3 척추, 4 목, 5 머리, 6 7 8 팔, 9 10 11 12 13 꼬리.
	const parentIndexList = [null, 0, 1, 2, 3, 4, 3, 6, 7, 2, 9, 10, 11, 12];
	const jointList = parentIndexList.map((parentIndex, jointIndex) => ({
		name: "joint" + jointIndex,
		parentIndex: parentIndex,
		translation: Vector3.create(createRandom() * 0.1, 0.2 + createRandom() * 0.1, createRandom() * 0.1),
		rotation: createRandomRotation(0.3),
		scale: jointIndex === 0 ? Vector3.create(1.5, 1.5, 1.5) : Vector3.one(),
	}));
	const skeleton = new E.Skeleton3D(jointList);
	const walkClip = createRandomClip(skeleton, "walk", 1.1, 9);
	walkClip.addEvent("left", 0.2);
	walkClip.addEvent("right", 0.75);
	const runClip = createRandomClip(skeleton, "run", 0.7, 6);
	runClip.setCycleOffset(0.25);
	runClip.addEvent("dash", 0.35);
	const sideClip = createRandomClip(skeleton, "side", 0.9, 7);
	const actionClip = createRandomClip(skeleton, "action", 0.6, 5);
	actionClip.setLoop(false);
	actionClip.addEvent("hit", 0.3);

	const moveTree = new E.BlendTree3D(E.BlendTreeType3D.twoDimensional);
	moveTree.setParameterNames("moveX", "moveZ");
	moveTree.addChild(walkClip, 0, 0.5);
	moveTree.addChild(runClip, 0, 2);
	moveTree.addChild(sideClip, 1, 0.3);
	moveTree.setChildSpeed(moveTree.addChild(sideClip, -1, 0.3), 1.25);

	const animator = new E.Animator3D(skeleton);
	const baseLayer = animator.getLayer(0);
	const moveIndex = baseLayer.addState(new E.AnimationState3D("move", moveTree));
	const actionIndex = baseLayer.addState(new E.AnimationState3D("action", actionClip));
	const toAction = new E.AnimationTransition3D(moveIndex, actionIndex);
	toAction.setDuration(0.3);
	toAction.setInterruptible(true);
	toAction.addCondition("action", AnimationConditionMode.if);
	baseLayer.addTransition(toAction);
	const toMove = new E.AnimationTransition3D(actionIndex, moveIndex);
	toMove.setExitTime(0.35);
	toMove.setDuration(0.2);
	toMove.setOffset(0.1);
	baseLayer.addTransition(toMove);
	const mask = new E.PoseMask3D(skeleton);
	mask.setBranchWeight(3, 0.8);
	const upperLayer = new E.AnimatorLayer3D("upper");
	upperLayer.setMask(mask);
	upperLayer.setWeight(0.7);
	upperLayer.addState(new E.AnimationState3D("none"));
	upperLayer.addState(new E.AnimationState3D("side", sideClip));
	animator.addLayer(upperLayer);
	const additiveLayer = new E.AnimatorLayer3D("additive");
	additiveLayer.setBlendMode(E.AnimatorLayerBlendMode.additive);
	additiveLayer.setWeight(0.4);
	additiveLayer.addState(new E.AnimationState3D("run", runClip));
	animator.addLayer(additiveLayer);
	animator.setRootMotionJoint(1);

	const armIk = new E.TwoBoneIk3D(skeleton, 6, 7, 8);
	armIk.setPoleDirection(Vector3.create(0.2, -0.3, -1));
	armIk.setWeight(0.75);
	const lookAt = new E.LookAtIk3D(skeleton, [3, 4, 5], [1, 1, 2]);
	lookAt.setMaximumAngle(1.2);
	const tailIk = new E.ChainIk3D(skeleton, 9, 13);
	tailIk.setJointLimit(10, 0.5);
	tailIk.setJointLimit(11, 0.4);
	const springBoneSystem = new E.SpringBoneSystem3D(skeleton);
	springBoneSystem.addCollider(E.SpringBoneCollider3D.createSphere(2, Vector3.create(0.05, 0.1, 0), 0.2));
	springBoneSystem.addCollider(E.SpringBoneCollider3D.createCapsule(1, Vector3.create(0, -0.2, 0.1), Vector3.create(0.1, 0.6, 0.2), 0.1));
	const tailChain = new E.SpringBoneChain3D(skeleton, [9, 10, 11, 12, 13]);
	const settings = new E.SpringBoneSettings3D();
	settings.stiffness = 0.6;
	settings.gravityPower = 0.9;
	settings.dragForce = 0.3;
	settings.hitRadius = 0.03;
	tailChain.setSettings(settings);
	tailChain.setEndLength(0.1);
	springBoneSystem.addChain(tailChain);

	let positionX = 0;
	let positionZ = 0;
	let heading = Quaternion.identity();
	for (let frameIndex = 0; frameIndex < 240; ++frameIndex) {
		const deltaTime = 0.006 + 0.005 * (frameIndex % 5);
		animator.setFloat("moveX", createRandom() * 0.1 + (frameIndex % 80) / 40 - 1);
		animator.setFloat("moveZ", (frameIndex % 100) / 45);
		if (frameIndex % 70 === 30) {
			animator.setTrigger("action");
		}
		if (frameIndex % 60 === 20) {
			animator.crossFade(1, 1, 0.25);
		}
		if (frameIndex % 60 === 50) {
			animator.crossFade(1, 0, 0.3, 0.2);
		}
		if (frameIndex === 104) {
			animator.crossFade(0, moveIndex, 0.4);
		}
		animator.update(deltaTime);
		for (const event of animator.takeEvents()) {
			lineList.push(`event ${frameIndex} ${event.getName()} ${event.getClipName()} ${event.getLayerIndex()} ${toBits(event.getWeight())}`);
		}
		const translation = animator.getRootMotionTranslation();
		const rotation = animator.getRootMotionRotation();
		positionX += translation.x;
		positionZ += translation.z;
		heading = heading.multiply(rotation);

		const pose = animator.getPose();
		armIk.setTargetPosition(Vector3.create(0.3 + createRandom() * 0.3, 1 + createRandom() * 0.3, 0.3 + createRandom() * 0.3));
		armIk.solve(pose);
		lookAt.setTargetPosition(Vector3.create(createRandom() * 3, 1.5 + createRandom(), 2 + createRandom()));
		lookAt.solve(pose);
		if (frameIndex % 3 === 0) {
			tailIk.setTargetPosition(Vector3.create(createRandom(), createRandom(), createRandom()));
			tailIk.solve(pose);
		}
		springBoneSystem.setModelTransform(Vector3.create(positionX, 0, positionZ), heading, 1.2);
		springBoneSystem.update(pose, deltaTime);
		if (frameIndex % 12 === 11) {
			lineList.push(`state ${frameIndex} ${baseLayer.getCurrentStateIndex()} ${baseLayer.getNextStateIndex()} ${toBits(baseLayer.getCurrentNormalizedTime())} ${toBits(baseLayer.getTransitionWeight())}`);
			lineList.push(`root ${frameIndex} ${toBits(positionX)} ${toBits(positionZ)} ${toBits(heading.y)} ${toBits(heading.w)}`);
			for (let jointIndex = 0; jointIndex < skeleton.getJointCount(); ++jointIndex) {
				lineList.push(`joint ${frameIndex} ${jointIndex} ${System.Array.from(pose.getValues().subarray(jointIndex * 10, jointIndex * 10 + 10)).map(toBits).join(" ")}`);
			}
		}
	}
	dumpInterpolations(lineList);
	return lineList.join("\n") + "\n";
}

//==============================================================================
// 헤드리스 크롬에서 장면을 돌려 덤프 글 받기.
//==============================================================================
async function runSceneInChrome() {
	const fs = await import("node:fs");
	const http = await import("node:http");
	const path = await import("node:path");
	const url = await import("node:url");
	const { createRequire } = await import("node:module");
	const { gotoPage, launchBrowser } = await import("../tests/chromepage.mjs");
	const puppeteer = createRequire(import.meta.url)("puppeteer-core");
	const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
	const server = http.createServer((request, response) => {
		const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
		const filePath = path.join(repositoryPath, requestPath);
		if (requestPath === "/") {
			response.writeHead(200, { "Content-Type": "text/html" });
			response.end("<!doctype html><title>animation3dcompare</title>");
			return;
		}
		if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath)) {
			response.writeHead(404);
			response.end();
			return;
		}
		response.writeHead(200, { "Content-Type": "text/javascript" });
		fs.createReadStream(filePath).pipe(response);
	});
	await new System.Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].find((chromePath) => chromePath && fs.existsSync(chromePath));
	const browser = await launchBrowser(puppeteer, { executablePath: executablePath, headless: true, args: ["--mute-audio"] });
	try {
		const page = await browser.newPage();
		await gotoPage(page, `http://127.0.0.1:${server.address().port}/`, {});
		return await page.evaluate(async () => {
			const compareModule = await import("/tools/animation3dcompare.mjs");
			return compareModule.runScene();
		});
	}
	finally {
		await browser.close();
		server.close();
	}
}

//==============================================================================
// 두 낱말이 같은지. (비트로 적은 수면 1e-6 안)
//==============================================================================
function isSameWord(expectedWord, actualWord) {
	if (expectedWord === actualWord) {
		return true;
	}
	if (!/^[0-9a-f]{16}$/.test(expectedWord) || !/^[0-9a-f]{16}$/.test(actualWord)) {
		return false;
	}
	const dataView = new System.DataView(new System.ArrayBuffer(16));
	dataView.setBigUint64(0, BigInt("0x" + expectedWord));
	dataView.setBigUint64(8, BigInt("0x" + actualWord));
	return System.Math.abs(dataView.getFloat64(0) - dataView.getFloat64(8)) <= 1e-6;
}

//==============================================================================
// 명령 줄로 돌리기.
//==============================================================================
async function main() {
	const fs = await import("node:fs");
	const modeName = process.argv[2];
	const filePath = process.argv[3];
	if (modeName === "--write" && filePath) {
		const dumpText = await runSceneInChrome();
		fs.writeFileSync(filePath, dumpText);
		console.log("덤프를 썼다: " + filePath + " (" + dumpText.split("\n").length + " 줄)");
	}
	else if (modeName === "--check" && filePath) {
		const expectedLineList = fs.readFileSync(filePath, "utf8").split("\n");
		const actualLineList = runScene().split("\n");
		const lineCount = System.Math.max(expectedLineList.length, actualLineList.length);
		let exactCount = 0;
		for (let lineIndex = 0; lineIndex < lineCount; ++lineIndex) {
			const expectedWordList = (expectedLineList[lineIndex] ?? "").split(" ");
			const actualWordList = (actualLineList[lineIndex] ?? "").split(" ");
			if (expectedWordList.length !== actualWordList.length || !expectedWordList.every((expectedWord, wordIndex) => isSameWord(expectedWord, actualWordList[wordIndex]))) {
				console.log(`${lineIndex + 1} 줄이 다르다\n파일: ${expectedLineList[lineIndex]}\n지금: ${actualLineList[lineIndex]}`);
				process.exit(1);
			}
			exactCount += expectedLineList[lineIndex] === actualLineList[lineIndex] ? 1 : 0;
		}
		console.log(`덤프가 같다: ${lineCount} 줄 (비트까지 같은 줄 ${exactCount})`);
	}
	else {
		process.stdout.write(runScene());
	}
}

if (typeof process !== "undefined" && process.argv && process.argv[1] && process.argv[1].endsWith("animation3dcompare.mjs")) {
	await main();
}
