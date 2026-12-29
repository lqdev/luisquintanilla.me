#!/bin/bash

# Check generated or prepared site size and enforce the Azure SWA file quota.

root="${1:-_public}"
warning_threshold="${SWA_FILE_WARNING_THRESHOLD:-12000}"

if [ ! -d "$root" ]; then
    echo "::error::Site directory does not exist: $root"
    exit 2
fi

if ! [[ "$warning_threshold" =~ ^[0-9]+$ ]] || [ "$warning_threshold" -lt 1 ] || [ "$warning_threshold" -gt 15000 ]; then
    echo "::error::SWA_FILE_WARNING_THRESHOLD must be between 1 and 15000"
    exit 2
fi

echo "📊 Website Size Analysis"
echo "========================"

# Azure Static Web Apps allows up to 15,000 files per app.
file_count=$(find "$root" -type f | wc -l | tr -d '[:space:]')
echo ""
echo "📄 Site files: $file_count"
if [ "$file_count" -ge "$warning_threshold" ]; then
    echo "::warning::SWA deployment contains $file_count files; threshold is $warning_threshold and the hard limit is 15000."
    echo "⚠ Approaching Azure Static Web Apps' 15,000-file limit."
fi
if [ "$file_count" -gt 15000 ]; then
    echo "::error::Deployment has $file_count files, exceeding the Azure limit of 15000."
    exit 1
fi

# Total site size
total_size=$(du -sh "$root" | cut -f1)
echo ""
echo "🚀 TOTAL WEBSITE SIZE: $total_size"
echo "================================="
echo ""
echo "🌐 Full Site: $total_size"

# Text-only site size (if it exists)
if [ -d "$root/text" ]; then
    text_size=$(du -sh "$root/text" | cut -f1)
    echo "📝 Text-Only Site Size: $text_size"
    
    # Calculate main site size (total minus text-only)
    # Note: This is an approximation since we're working with human-readable sizes
    echo "🎨 Main Site Size: ~$(du -sh --exclude=text "$root" | cut -f1)"
else
    echo "📝 Text-Only Site: Not found"
    echo "🎨 Main Site Size: $total_size"
fi

echo ""
echo "📁 Directory Breakdown:"
echo "----------------------"

# Show breakdown of major directories
for dir in "$root"/*/ "$root"/.[!.]*/; do
    if [ -d "$dir" ]; then
        dir_name=$(basename "$dir")
        dir_size=$(du -sh "$dir" | cut -f1)
        printf "%-15s %s\n" "$dir_name:" "$dir_size"
    fi
done

echo ""
echo "📈 Content Statistics:"
echo "---------------------"

# Count files in main areas
if [ -d "$root/posts" ]; then
    post_count=$(find "$root/posts" -name "index.html" | wc -l)
    echo "📄 Posts: $post_count"
fi

if [ -d "$root/notes" ]; then
    note_count=$(find "$root/notes" -name "index.html" | wc -l)
    echo "📝 Notes: $note_count"
fi

if [ -d "$root/responses" ]; then
    response_count=$(find "$root/responses" -name "index.html" | wc -l)
    echo "💬 Responses: $response_count"
fi

if [ -d "$root/text" ]; then
    text_page_count=$(find "$root/text" -name "*.html" | wc -l)
    echo "🔤 Text-Only Pages: $text_page_count"
fi

echo ""
