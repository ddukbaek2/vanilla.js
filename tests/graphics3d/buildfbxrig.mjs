//==============================================================================
// 시험용 FBX 를 파일로 쓰기. (node tests/graphics3d/buildfbxrig.mjs <폴더>)
// - 러스트 판(vanilla-engine)의 tests/assets/fbxrig 에 둔다. 두 엔진 시험이 같은 바이트를 읽고, reference.json 의 원본 값과 견준다.
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import { createRigReference, createRigTable } from "./fbxrigfixture.mjs";

const outputDirectory = process.argv[2];
if (outputDirectory === undefined) {
	throw new Error("폴더를 준다");
}
fs.mkdirSync(outputDirectory, { recursive: true });
for (const [fileName, bytes] of Object.entries(createRigTable())) {
	fs.writeFileSync(path.join(outputDirectory, fileName), bytes);
}
fs.writeFileSync(path.join(outputDirectory, "reference.json"), JSON.stringify(await createRigReference(), null, "\t") + "\n");
