module PartialViews

// Import all the modular view components
open ComponentViews
open TagViews  
open FeedViews
open ContentViews
open CollectionViews
open LayoutViews

// Re-export commonly used functions to maintain compatibility with existing code
// This provides a single entry point while using the modular architecture

// Components (from ComponentViews)
let emptyView = ComponentViews.emptyView
let underConstructionView = ComponentViews.underConstructionView
let seasonalCheckmarkEmoji = ComponentViews.seasonalCheckmarkEmoji
let cardHeader = ComponentViews.cardHeader
let cardFooter = ComponentViews.cardFooter
let albumCardFooter = ComponentViews.albumCardFooter
let feedBacklink = ComponentViews.feedBacklink
let webmentionForm = ComponentViews.webmentionForm

// Tags (from TagViews)
let tagLinkView = TagViews.tagLinkView
let tagPostLinkView = TagViews.tagPostLinkView
let tagResponseLinkView = TagViews.tagResponseLinkView
let allTagsView = TagViews.allTagsView

// Feeds (from FeedViews)
let rollLinkView = FeedViews.rollLinkView
let blogRollView = FeedViews.blogRollView
let podRollView = FeedViews.podRollView
let forumsView = FeedViews.forumsView
let youTubeFeedView = FeedViews.youTubeFeedView
let aiStarterPackFeedView = FeedViews.aiStarterPackFeedView

// Content (from ContentViews)
let feedPostView = ContentViews.feedPostView
let notePostView = ContentViews.notePostView
let bookmarkPostView = ContentViews.bookmarkPostView
let bookPostView = ContentViews.bookPostView
let reviewPostView = ContentViews.reviewPostView
let albumPostView = ContentViews.albumPostView
let presentationPageView = ContentViews.presentationPageView
let liveStreamPageView = ContentViews.liveStreamPageView
let feedPostViewWithBacklink = ContentViews.feedPostViewWithBacklink
let notePostViewWithBacklink = ContentViews.notePostViewWithBacklink
let albumPostViewWithBacklink = ContentViews.albumPostViewWithBacklink

// Collections (from CollectionViews)
let recentPostsView = CollectionViews.recentPostsView
let feedView = CollectionViews.feedView
let notesView = CollectionViews.notesView
let responseView = CollectionViews.responseView
let bookmarkView = CollectionViews.bookmarkView
let bookmarkResponseView = CollectionViews.bookmarkResponseView
let rsvpView = CollectionViews.rsvpView
let libraryView = CollectionViews.libraryView
let reviewsView = CollectionViews.reviewsView
let snippetsView = CollectionViews.snippetsView
let wikisView = CollectionViews.wikisView
let aiMemexView = CollectionViews.aiMemexView
let presentationsView = CollectionViews.presentationsView
let readLaterView = CollectionViews.readLaterView
let liveStreamsView = CollectionViews.liveStreamsView
let albumsPageView = CollectionViews.albumsPageView
let marketplaceIndexView = CollectionViews.marketplaceIndexView
let albumPageView = CollectionViews.albumPageView
let albumCollectionsPageView = CollectionViews.albumCollectionsPageView
let albumCollectionDetailView = CollectionViews.albumCollectionDetailView
let playlistCollectionsPageView = CollectionViews.playlistCollectionsPageView
let playlistCollectionDetailView = CollectionViews.playlistCollectionDetailView
let unifiedFeedView = CollectionViews.unifiedFeedView
let enhancedSubscriptionHubView = CollectionViews.enhancedSubscriptionHubView

// Layout (from LayoutViews)
let homeView = LayoutViews.homeView
let contentView = LayoutViews.contentView
let contentViewWithTitle = LayoutViews.contentViewWithTitle
let specializedContentView = LayoutViews.specializedContentView
let mediaPageView = LayoutViews.mediaPageView
let marketplaceListingView = LayoutViews.marketplaceListingView
let snippetPageView = LayoutViews.snippetPageView
let wikiPageView = LayoutViews.wikiPageView
let aiMemexPageView = LayoutViews.aiMemexPageView
let reviewPageView = LayoutViews.reviewPageView
let liveStreamView = LayoutViews.liveStreamView
let blogPostView = LayoutViews.blogPostView
let postPaginationView = LayoutViews.postPaginationView
let eventView = LayoutViews.eventView
let linkView = LayoutViews.linkView
