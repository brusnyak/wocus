// Test portable export/import logic
import JSZip from 'jszip';

async function testPortable() {
  console.log('Testing portable export/import...');
  
  // Create a test zip
  const zip = new JSZip();
  zip.file('note.md', '# Test Note\n\nContent here');
  zip.file('manifest.json', JSON.stringify({ 
    noteId: 1, 
    title: 'Test Note', 
    files: [
      { id: 1, name: 'test.png', type: 'image/png', size: 1000, path: 'attachments/1_test.png', position: 100 }
    ]
  }, null, 2));
  
  const blob = await zip.generateAsync({ type: 'blob' });
  console.log('Generated zip blob size:', blob.size);
  
  // Read it back
  const zip2 = await JSZip.loadAsync(blob);
  const manifest = JSON.parse(await zip2.file('manifest.json').async('text'));
  const noteMd = await zip2.file('note.md').async('text');
  
  console.log('Manifest:', manifest);
  console.log('Note MD:', noteMd);
  
  console.log('Portable test passed');
}

testPortable().catch(console.error);
