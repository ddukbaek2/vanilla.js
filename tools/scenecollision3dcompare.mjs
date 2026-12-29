//==============================================================================
// 씬의 충돌과 길 찾기 두 엔진 견주기. (같은 씬 파일에서 지은 물리와 길 찾기 메시가 vanilla.js 와 러스트 vanilla-engine 에서 비트까지 같은지)
// - 실행: NODE_PATH=$(npm root -g) node tools/scenecollision3dcompare.mjs                     헤드리스 크롬으로 씬을 읽어 덤프를 찍는다.
//         NODE_PATH=$(npm root -g) node tools/scenecollision3dcompare.mjs --write <파일>       덤프를 파일에 쓴다. (러스트 저장소의 src/scenecollision3d/comparison.txt)
//         NODE_PATH=$(npm root -g) node tools/scenecollision3dcompare.mjs --check <파일>       파일과 견준다. 다르면 첫 다른 줄을 찍고 끝 코드 1.
// - 장면과 줄의 꼴은 tests/scenecollision3d/scenecollisiondump.js 의 머리말에 있다. 러스트 쪽은 src/scenecollision3d/tests.rs 가 이 파일과 견준다. (cargo test)
//==============================================================================
import * as fs from "node:fs";
import { runCollisionPage } from "../tests/scenecollision3d/scenecollisionpage.mjs";

const dump = await runCollisionPage(async () => {
	const E = await import("/import.js");
	const { writeSceneCollisionDump } = await import("/tests/scenecollision3d/scenecollisiondump.js");
	const lineList = await writeSceneCollisionDump(E, document.createElement("canvas").getContext("webgl2"));
	return lineList.join("\n") + "\n";
});
const [mode, filePath] = process.argv.slice(2);
if (mode === "--write") {
	fs.writeFileSync(filePath, dump);
	console.log("썼다: " + filePath + " (" + dump.split("\n").length + " 줄)");
}
else if (mode === "--check") {
	const expectedList = fs.readFileSync(filePath, "utf8").split("\n");
	const lineList = dump.split("\n");
	const differentIndex = lineList.findIndex((line, index) => line !== expectedList[index]);
	if (differentIndex >= 0 || lineList.length !== expectedList.length) {
		console.log("다르다: " + (differentIndex + 1) + " 번째 줄\n  지금 " + lineList[differentIndex] + "\n  파일 " + expectedList[differentIndex]);
		process.exit(1);
	}
	console.log("같다: " + lineList.length + " 줄");
}
else {
	process.stdout.write(dump);
}
